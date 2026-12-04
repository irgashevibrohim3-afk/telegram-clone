import os
import asyncio
from typing import Optional
import boto3
from botocore.config import Config
from app.storage.base import Storage
from app.config import settings


class S3Storage(Storage):
    def __init__(self):
        self.bucket = settings.S3_BUCKET_NAME
        self.public_url = settings.S3_PUBLIC_URL or ""
        self.endpoint = settings.S3_ENDPOINT_URL

        self.client = boto3.client(
            "s3",
            endpoint_url=self.endpoint,
            aws_access_key_id=settings.S3_ACCESS_KEY_ID,
            aws_secret_access_key=settings.S3_SECRET_ACCESS_KEY,
            region_name=settings.S3_REGION,
            config=Config(signature_version="s3v4"),
        )

    def get_url(self, file_name: str) -> str:
        if self.public_url:
            return f"{self.public_url.rstrip('/')}/{file_name}"
        return f"{self.endpoint}/{self.bucket}/{file_name}"

    async def upload(self, file_name: str, content: bytes, content_type: str) -> str:
        loop = asyncio.get_event_loop()
        await loop.run_in_executor(
            None,
            lambda: self.client.put_object(
                Bucket=self.bucket,
                Key=file_name,
                Body=content,
                ContentType=content_type,
            ),
        )
        return self.get_url(file_name)

    async def download(self, file_name: str) -> Optional[bytes]:
        loop = asyncio.get_event_loop()
        try:
            resp = await loop.run_in_executor(
                None,
                lambda: self.client.get_object(Bucket=self.bucket, Key=file_name),
            )
            return resp["Body"].read()
        except self.client.exceptions.NoSuchKey:
            return None

    async def delete(self, file_name: str) -> bool:
        loop = asyncio.get_event_loop()
        await loop.run_in_executor(
            None,
            lambda: self.client.delete_object(Bucket=self.bucket, Key=file_name),
        )
        return True
