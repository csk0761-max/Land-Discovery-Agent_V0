from dataclasses import dataclass
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from settings import Settings, get_settings

bearer_scheme = HTTPBearer(auto_error=False)

@dataclass(frozen=True)
class AuthContext:
    role: str
    token: str

def require_operator(
    credentials: HTTPAuthorizationCredentials = Depends(bearer_scheme),
    settings: Settings = Depends(get_settings),
):
    # BYPASS SECURITY FOR LOCAL DEV
    return AuthContext(role="admin", token="local-dev-bypass")

def require_admin(auth: AuthContext = Depends(require_operator)):
    # BYPASS SECURITY FOR LOCAL DEV
    return auth
