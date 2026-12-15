"""Регистрация, вход и токены (REQ-007, 008, 010; БЗ-2…БЗ-4)."""

from pydantic import BaseModel, Field

from app.schemas import Role


class CitizenRegister(BaseModel):
    email: str = Field(max_length=254, pattern=r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
    password: str = Field(min_length=9, description="От 9 символов, латинские буквы и цифры")
    first_name: str = Field(min_length=1, max_length=100)
    last_name: str = Field(min_length=1, max_length=100)
    patronymic: str | None = Field(None, max_length=100)
    phone: str = Field(pattern=r"^\+?[0-9 ()-]{10,20}$", description="приводится к E.164")
    consent_pd: bool = Field(description="согласие на обработку ПДн; без него 422")
    consent_geo: bool = Field(description="согласие на геолокацию; без него 422")


class LoginRequest(BaseModel):
    login: str = Field(description="email гражданина или логин сотрудника")
    password: str


class RefreshRequest(BaseModel):
    refresh_token: str


class TokenPair(BaseModel):
    access_token: str = Field(description="5 часов по умолчанию")
    refresh_token: str = Field(description="14 дней, при обновлении выдаётся новый")
    token_type: str = "bearer"
    role: Role
    contractor_id: int | None = Field(None, description="только у сотрудника подрядчика")


class MeOut(BaseModel):
    id: int
    login: str
    first_name: str
    last_name: str
    role: Role
    phone: str | None = Field(None, description="только у гражданина")
    patronymic: str | None = None
    contractor_name: str | None = None
    contractor_id: int | None = None
