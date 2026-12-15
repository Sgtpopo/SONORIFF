"""Authentication endpoints (register, login, Google OAuth, guest session, current user)."""

import re
import secrets
from typing import Optional

import httpx
from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials
from sqlalchemy.orm import Session

from app.auth import (
    bearer_scheme,
    create_access_token,
    create_guest_user,
    decode_token,
    get_current_user,
    hash_password,
    verify_password,
)
from app.config import get_settings
from app.database import get_db
from app.models import AnalysisJob, Song, User, YouTubeSession
from app.schemas import AuthResponse, GoogleAuthRequest, LoginRequest, RegisterRequest, UserResponse

router = APIRouter(prefix="/auth", tags=["auth"])

EMAIL_REGEX = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def _migrate_guest_data(
    db: Session,
    target_user: User,
    credentials: Optional[HTTPAuthorizationCredentials],
) -> None:
    """Transfer songs, jobs, and YouTube sessions from a guest token to a signed-in account."""
    if not credentials or not credentials.credentials:
        return
    guest_id = decode_token(credentials.credentials)
    if not guest_id or guest_id == target_user.id:
        return
    guest = db.query(User).filter(User.id == guest_id, User.is_guest.is_(True)).first()
    if not guest:
        return

    db.query(Song).filter(Song.user_id == guest.id).update(
        {"user_id": target_user.id}, synchronize_session=False
    )
    db.query(AnalysisJob).filter(AnalysisJob.user_id == guest.id).update(
        {"user_id": target_user.id}, synchronize_session=False
    )

    existing_video_ids = {
        row[0]
        for row in db.query(YouTubeSession.video_id)
        .filter(YouTubeSession.user_id == target_user.id)
        .all()
    }
    guest_yt_sessions = db.query(YouTubeSession).filter(YouTubeSession.user_id == guest.id).all()
    for sess in guest_yt_sessions:
        if sess.video_id in existing_video_ids:
            db.delete(sess)
        else:
            sess.user_id = target_user.id
            existing_video_ids.add(sess.video_id)


@router.post("/register", response_model=AuthResponse, status_code=status.HTTP_201_CREATED)
def register(
    payload: RegisterRequest,
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(bearer_scheme),
    db: Session = Depends(get_db),
):
    email = payload.email.strip().lower()
    if not EMAIL_REGEX.match(email):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Please enter a valid email address.")

    existing = db.query(User).filter(User.email == email).first()
    if existing:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="An account with this email already exists.")

    user = User(
        email=email,
        password_hash=hash_password(payload.password),
        display_name=payload.display_name.strip(),
        is_guest=False,
    )
    db.add(user)
    db.flush()
    _migrate_guest_data(db, user, credentials)
    db.commit()
    db.refresh(user)
    token = create_access_token(user.id)
    return AuthResponse(access_token=token, user=UserResponse.model_validate(user))


@router.post("/login", response_model=AuthResponse)
def login(
    payload: LoginRequest,
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(bearer_scheme),
    db: Session = Depends(get_db),
):
    email = payload.email.strip().lower()
    user = db.query(User).filter(User.email == email).first()
    if not user or not verify_password(payload.password, user.password_hash):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid email or password.")
    _migrate_guest_data(db, user, credentials)
    db.commit()
    db.refresh(user)
    token = create_access_token(user.id)
    return AuthResponse(access_token=token, user=UserResponse.model_validate(user))


@router.post("/google", response_model=AuthResponse)
def google_login(
    payload: GoogleAuthRequest,
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(bearer_scheme),
    db: Session = Depends(get_db),
):
    settings = get_settings()
    if not settings.google_client_id:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Google Sign-In is not configured on this server.",
        )

    try:
        res = httpx.get(
            "https://oauth2.googleapis.com/tokeninfo",
            params={"id_token": payload.credential},
            timeout=8.0,
        )
    except httpx.HTTPError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Could not reach Google verification service.",
        ) from exc

    if res.status_code != 200:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid Google credential.")

    data = res.json()
    if data.get("aud") != settings.google_client_id or str(data.get("email_verified")).lower() != "true":
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Unverified Google account or audience mismatch.")

    email = (data.get("email") or "").strip().lower()
    if not email:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Google account did not provide an email.")

    user = db.query(User).filter(User.email == email).first()
    if not user:
        display_name = (data.get("name") or email.split("@")[0]).strip()[:120] or "Musician"
        user = User(
            email=email,
            password_hash=hash_password(secrets.token_urlsafe(32)),
            display_name=display_name,
            is_guest=False,
        )
        db.add(user)
        db.flush()

    _migrate_guest_data(db, user, credentials)
    db.commit()
    db.refresh(user)
    token = create_access_token(user.id)
    return AuthResponse(access_token=token, user=UserResponse.model_validate(user))


@router.post("/guest", response_model=AuthResponse)
def guest_session(db: Session = Depends(get_db)):
    user = create_guest_user(db)
    token = create_access_token(user.id)
    return AuthResponse(access_token=token, user=UserResponse.model_validate(user))


@router.get("/me", response_model=UserResponse)
def me(current_user: User = Depends(get_current_user)):
    return UserResponse.model_validate(current_user)
