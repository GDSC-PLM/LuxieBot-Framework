import datetime
from typing import Any, Dict, Optional

import motor.motor_asyncio

from db.interfaces.i_notion_link_repo import INotionLinkRepository


class MongoNotionLinkRepository(INotionLinkRepository):
    def __init__(self, collection: motor.motor_asyncio.AsyncIOMotorCollection):
        self.collection = collection

    async def initialize(self) -> None:
        await self.collection.create_index("discord_id", unique=True)
        await self.collection.create_index("notion_user_id", unique=True)

    @staticmethod
    def _serialize(doc: Optional[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
        if not doc:
            return None
        linked_at = doc.get("linked_at")
        return {
            "discord_id": doc["discord_id"],
            "notion_user_id": doc["notion_user_id"],
            "notion_email": doc.get("notion_email"),
            "notion_name": doc.get("notion_name"),
            "workspace_id": doc.get("workspace_id"),
            "workspace_name": doc.get("workspace_name"),
            "verified": bool(doc.get("verified", True)),
            "linked_at": linked_at.isoformat()
            if isinstance(linked_at, datetime.datetime)
            else linked_at,
        }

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
        # Remove any stale link pointing to the same Notion user from a different Discord account
        await self.collection.delete_one(
            {"notion_user_id": notion_user_id, "discord_id": {"$ne": discord_id}}
        )

        now = datetime.datetime.now(datetime.UTC)
        update = {
            "$set": {
                "discord_id": discord_id,
                "notion_user_id": notion_user_id,
                "notion_email": notion_email.lower() if notion_email else None,
                "notion_name": notion_name,
                "workspace_id": workspace_id,
                "workspace_name": workspace_name,
                "verified": verified,
                "linked_at": now,
            }
        }
        await self.collection.update_one(
            {"discord_id": discord_id}, update, upsert=True
        )
        doc = await self.collection.find_one({"discord_id": discord_id})
        return self._serialize(doc)  # type: ignore[return-value]

    async def get_by_discord_id(self, discord_id: str) -> Optional[Dict[str, Any]]:
        doc = await self.collection.find_one({"discord_id": discord_id})
        return self._serialize(doc)

    async def get_by_notion_user_id(
        self, notion_user_id: str
    ) -> Optional[Dict[str, Any]]:
        doc = await self.collection.find_one({"notion_user_id": notion_user_id})
        return self._serialize(doc)

    async def delete_by_discord_id(self, discord_id: str) -> bool:
        result = await self.collection.delete_one({"discord_id": discord_id})
        return result.deleted_count > 0
