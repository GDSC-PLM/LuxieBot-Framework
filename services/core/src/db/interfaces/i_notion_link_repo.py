from abc import ABC, abstractmethod
from typing import Any, Dict, Optional


class INotionLinkRepository(ABC):
    @abstractmethod
    async def initialize(self) -> None:
        pass

    @abstractmethod
    async def upsert_link(
        self,
        discord_id: str,
        notion_user_id: str,
        notion_email: Optional[str],
        notion_name: Optional[str],
        workspace_id: Optional[str] = None,
        workspace_name: Optional[str] = None,
        verified: bool = True,
    ) -> Dict[str, Any]:
        pass

    @abstractmethod
    async def get_by_discord_id(self, discord_id: str) -> Optional[Dict[str, Any]]:
        pass

    @abstractmethod
    async def get_by_notion_user_id(self, notion_user_id: str) -> Optional[Dict[str, Any]]:
        pass

    @abstractmethod
    async def delete_by_discord_id(self, discord_id: str) -> bool:
        pass
