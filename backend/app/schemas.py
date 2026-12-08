from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field

Priority = Literal["low", "normal", "high", "urgent"]
DelegationMode = Literal["auto", "single", "all"]


class LoginIn(BaseModel):
    username: str = Field(min_length=1, max_length=64)
    password: str = Field(min_length=1, max_length=256)


class ChangePasswordIn(BaseModel):
    old_password: str = Field(min_length=1, max_length=256)
    new_password: str = Field(min_length=8, max_length=256)


class TaskCreateIn(BaseModel):
    title: str = Field(min_length=2, max_length=200)
    description: str = Field(default="", max_length=50000)
    priority: Priority = "normal"
    delegation_mode: DelegationMode = "auto"
    assigned_agent_id: int | None = None
    assign_to: str | None = None  # slug
    approval_required: bool | None = None
    max_retries: int = Field(default=2, ge=0, le=10)
    attachments: list[int] | None = None  # attachment IDs to link to this task


class TaskUpdateIn(BaseModel):
    title: str | None = Field(default=None, min_length=2, max_length=200)
    description: str | None = Field(default=None, max_length=50000)
    priority: Priority | None = None
    delegation_mode: DelegationMode | None = None
    deadline: str | None = Field(default=None, max_length=64)
    max_retries: int | None = Field(default=None, ge=0, le=5)
    attachments: list[int] | None = None  # attachment IDs to link to this task


class TaskCommentIn(BaseModel):
    body: str = Field(min_length=1, max_length=10000)


class TaskInstructionIn(BaseModel):
    instruction: str = Field(min_length=1, max_length=10000)
    apply_to_description: bool = True


class TaskAssignIn(BaseModel):
    agent_id: int = Field(ge=1)


class TaskAttachmentIn(BaseModel):
    filename: str = Field(min_length=1, max_length=255)
    mime_type: str = Field(default="application/octet-stream")
    size_bytes: int = Field(default=0, ge=0)
    sha256: str | None = None
    task_id: int = Field(ge=1)


class AgentCreateIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    slug: str = Field(min_length=1, max_length=80)
    department_id: int
    job_title: str = Field(min_length=1, max_length=120)
    avatar: str = Field(default="🧑‍💼", max_length=16)
    personality: str = Field(default="", max_length=2000)
    system_prompt: str = Field(default="", max_length=8000)
    capabilities: str = Field(default="", max_length=2000)
    provider_id: int | None = None
    model: str | None = Field(default=None, max_length=200)
    memory_config: str = Field(default='{"window":12,"notes":true}', max_length=500)
    is_active: int = 1


class AgentUpdateIn(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=80)
    department_id: int | None = None
    job_title: str | None = Field(default=None, min_length=1, max_length=120)
    avatar: str | None = Field(default=None, max_length=16)
    personality: str | None = Field(default=None, max_length=2000)
    system_prompt: str | None = Field(default=None, max_length=8000)
    capabilities: str | None = Field(default=None, max_length=2000)
    provider_id: int | None = None
    model: str | None = Field(default=None, max_length=200)
    memory_config: str | None = Field(default=None, max_length=500)
    is_active: int | None = None


class ProviderCreateIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    type: Literal["ollama", "openai", "openrouter", "openclaw"]
    base_url: str = Field(min_length=1, max_length=2000)
    api_key: str | None = Field(default=None, max_length=512)
    is_paid: bool = False
    enabled: bool = True


class ProviderUpdateIn(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=80)
    base_url: str | None = Field(default=None, min_length=1, max_length=2000)
    api_key: str | None = Field(default=None, max_length=512)
    is_paid: bool | None = None
    enabled: bool | None = None


class DefaultModelIn(BaseModel):
    model: str = Field(min_length=1, max_length=200)


class PullModelIn(BaseModel):
    provider_id: int
    name: str = Field(min_length=1, max_length=200)


class SettingsIn(BaseModel):
    values: dict[str, Any]


class FreeModeIn(BaseModel):
    enabled: bool
    acknowledge_paid: bool = False


class ApprovalIn(BaseModel):
    approve: bool


class PromptTemplateIn(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    category: str = Field(min_length=1, max_length=100)
    content: str = Field(min_length=1)
    variables: list[str] = Field(default_factory=list)
    is_favorite: bool = False


class PromptTemplateOut(PromptTemplateIn):
    id: int
    version: int
    created_at: str
    updated_at: str


class ProviderQuotaIn(BaseModel):
    quota_type: str = Field(default="tokens")
    quota_value: int = Field(default=0, ge=0)
    reset_period: str = Field(default="monthly")
    alert_threshold: float = Field(default=0.8, ge=0, le=1)
    cost_per_token_input: float = Field(default=0, ge=0)
    cost_per_token_output: float = Field(default=0, ge=0)


class ProviderQuotaOut(ProviderQuotaIn):
    id: int
    provider_id: int
    used_value: int
    created_at: str
    updated_at: str


class UsageAlertOut(BaseModel):
    id: int
    provider_id: int | None
    alert_type: str
    message: str
    severity: str
    created_at: str


class UserOut(BaseModel):
    id: int
    username: str
    role: str
    is_active: int
    created_at: str


class UserCreateIn(BaseModel):
    username: str = Field(min_length=3, max_length=64)
    password: str = Field(min_length=8, max_length=256)
    role: str = Field(default="operator")
    is_active: int = Field(default=1, ge=0, le=1)


class UserUpdateIn(BaseModel):
    password: str | None = Field(default=None, min_length=8, max_length=256)
    role: str | None = None
    is_active: int | None = Field(default=None, ge=0, le=1)


class BackupVerifyIn(BaseModel):
    filename: str


class BackupRestoreIn(BaseModel):
    filename: str
    acknowledge: bool = False
