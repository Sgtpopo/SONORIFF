"""Tests for legitimate email accounts, guest-to-account migration, and YouTube session sync."""


def test_email_validation_and_guest_migration(client):
    # Invalid email rejected
    bad_reg = client.post(
        "/api/v1/auth/register",
        json={"email": "not-an-email", "password": "password123", "display_name": "Bad"},
    )
    assert bad_reg.status_code == 400

    # Create guest session and save a YouTube session as guest
    guest_res = client.post("/api/v1/auth/guest")
    assert guest_res.status_code == 200
    guest_token = guest_res.json()["access_token"]
    guest_headers = {"Authorization": f"Bearer {guest_token}"}

    put_res = client.put(
        "/api/v1/youtube-sessions/dQw4w9WgXcQ",
        headers=guest_headers,
        json={
            "title": "Church Worship Song",
            "chordpro_content": "{title: Church Worship Song}\n{key: G}\n[G]Praise [D]Him",
            "chords": [{"id": "1", "start_time": 0.0, "end_time": 2.0, "chord_name": "G", "confidence": 0.9}],
        },
    )
    assert put_res.status_code == 200
    assert put_res.json()["video_id"] == "dQw4w9WgXcQ"

    # Register a real Gmail account while passing the guest Bearer token -> auto-migrates
    reg_res = client.post(
        "/api/v1/auth/register",
        headers=guest_headers,
        json={"email": "worship.leader@gmail.com", "password": "strongpassword", "display_name": "Worship Leader"},
    )
    assert reg_res.status_code == 201
    user_data = reg_res.json()["user"]
    assert user_data["is_guest"] is False
    assert user_data["email"] == "worship.leader@gmail.com"

    user_token = reg_res.json()["access_token"]
    user_headers = {"Authorization": f"Bearer {user_token}"}

    # Migrated YouTube session is now in the new account's list
    list_res = client.get("/api/v1/youtube-sessions", headers=user_headers)
    assert list_res.status_code == 200
    items = list_res.json()
    assert len(items) == 1
    assert items[0]["video_id"] == "dQw4w9WgXcQ"
    assert items[0]["title"] == "Church Worship Song"

    # Login with the same email & password works
    login_res = client.post(
        "/api/v1/auth/login",
        json={"email": "worship.leader@gmail.com", "password": "strongpassword"},
    )
    assert login_res.status_code == 200
    assert login_res.json()["user"]["email"] == "worship.leader@gmail.com"


def test_youtube_session_isolation_and_delete(client):
    reg2 = client.post(
        "/api/v1/auth/register",
        json={"email": "other.musician@gmail.com", "password": "strongpassword", "display_name": "Other"},
    )
    assert reg2.status_code == 201
    other_headers = {"Authorization": f"Bearer {reg2.json()['access_token']}"}

    # Other user should NOT see user1's session
    list_other = client.get("/api/v1/youtube-sessions", headers=other_headers)
    assert list_other.status_code == 200
    assert list_other.json() == []

    # Other user creates and deletes their own session
    put_other = client.put(
        "/api/v1/youtube-sessions/abc12345678",
        headers=other_headers,
        json={"title": "My Track", "chordpro_content": "{key: C}", "chords": []},
    )
    assert put_other.status_code == 200

    del_other = client.delete("/api/v1/youtube-sessions/abc12345678", headers=other_headers)
    assert del_other.status_code == 204
    assert client.get("/api/v1/youtube-sessions/abc12345678", headers=other_headers).status_code == 404
