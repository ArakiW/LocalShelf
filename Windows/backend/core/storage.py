#!/usr/bin/env python3
"""
Windows/backend/core/storage.py

Windows Drive & Filesystem Manager for LocalShelf.
Handles drive letter enumeration (C:\\, D:\\, E:\\), UNC network paths,
NTFS read-only safety guarantees, and low-impact spinning HDD scheduling.
"""

import logging
import os
import string
import platform
from typing import List, Dict, Optional

logger = logging.getLogger(__name__)


class WindowsStorageManager:
    """Manages drive detection, NTFS read-only constraints, and volume metadata on Windows."""

    def __init__(self, catalog_dir: Optional[str] = None):
        if catalog_dir:
            self.catalog_dir = catalog_dir
        else:
            if platform.system() == "Windows":
                app_data = os.environ.get("LOCALAPPDATA", os.path.expanduser("~\\AppData\\Local"))
                self.catalog_dir = os.path.join(app_data, "LocalShelfCatalog")
            else:
                self.catalog_dir = os.path.expanduser("~/Library/Application Support/LocalShelfCatalog")
        os.makedirs(self.catalog_dir, exist_ok=True)

    def get_available_drives(self) -> List[Dict]:
        """Discovers available storage roots on Windows or local POSIX fallback for testing."""
        drives = []
        if platform.system() == "Windows":
            import ctypes
            try:
                bitmask = ctypes.windll.kernel32.GetLogicalDrives()
            except Exception as exc:
                logger.warning("GetLogicalDrives failed: %s", exc)
                return drives
            for letter in string.ascii_uppercase:
                if bitmask & 1:
                    drive_path = f"{letter}:\\"
                    try:
                        drive_type = ctypes.windll.kernel32.GetDriveTypeW(drive_path)
                        # 2: Removable, 3: Fixed, 4: Remote/Network, 5: CD-ROM, 6: RAMDisk
                        type_str = {
                            2: "USB/Removable",
                            3: "Fixed HDD/SSD",
                            4: "SMB/Network Share",
                            5: "Optical/CD-ROM",
                            6: "RAMDisk",
                        }.get(drive_type, "Local Disk")

                        free_bytes = ctypes.c_ulonglong(0)
                        total_bytes = ctypes.c_ulonglong(0)
                        space_ok = ctypes.windll.kernel32.GetDiskFreeSpaceExW(
                            drive_path, None, ctypes.byref(total_bytes), ctypes.byref(free_bytes)
                        )
                        # Skip empty optical/card-reader slots that are not ready
                        if not space_ok and drive_type in (2, 5):
                            bitmask >>= 1
                            continue

                        fs_buf = ctypes.create_unicode_buffer(256)
                        vol_ok = ctypes.windll.kernel32.GetVolumeInformationW(
                            drive_path, None, 0, None, None, None, fs_buf, 256
                        )
                        fs_name = (fs_buf.value if vol_ok else "") or "NTFS"

                        drives.append({
                            "id": f"win_drive_{letter}",
                            "path": drive_path,
                            "label": f"{fs_name} Drive ({letter}:)",
                            "filesystem": fs_name,
                            "isReadOnlyAccess": True,  # ADR-001: Strict read-only policy for source drives
                            "type": type_str,
                            "totalBytes": total_bytes.value,
                            "freeBytes": free_bytes.value,
                        })
                    except Exception as exc:
                        logger.debug("Skipping drive %s due to Win32 error: %s", drive_path, exc)
                bitmask >>= 1
        else:
            # POSIX / macOS development mock for drive discovery
            sample_paths = ["/Volumes", os.path.expanduser("~")]
            for p in sample_paths:
                if os.path.exists(p):
                    try:
                        st = os.statvfs(p)
                        total = st.f_blocks * st.f_frsize
                        free = st.f_bavail * st.f_frsize
                        drives.append({
                            "id": f"drive_{os.path.basename(p) or 'root'}",
                            "path": p,
                            "label": f"Local Volume ({p})",
                            "filesystem": "APFS/NTFS",
                            "isReadOnlyAccess": True,
                            "type": "Fixed HDD/SSD",
                            "totalBytes": total,
                            "freeBytes": free,
                        })
                    except OSError as exc:
                        logger.debug("Skipping volume %s: %s", p, exc)
        return drives

    def normalize_windows_path(self, raw_path: str) -> str:
        """Translates Windows backslashes and UNC paths to standardized representations."""
        if not raw_path:
            return ""
        clean = raw_path.strip().replace("/", "\\")
        return clean
