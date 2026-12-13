#!/usr/bin/env python3
"""Bundled sample catalog, shown per category only while the user library has nothing of that kind."""


def get_sample_library():
    return {
        "films": [
            {
                "assetId": "film_interstellar_2014",
                "title": "Interstellar",
                "year": 2014,
                "edition": "Director's Cut",
                "quality": "4K UHD",
                "hdr": "Dolby Vision",
                "audio": "Dolby Atmos",
                "plot": "A team of explorers travel through a wormhole in space in an attempt to ensure humanity's survival.",
                "poster": "https://images.unsplash.com/photo-1506703719100-a0f3a48c0f86?w=600&auto=format&fit=crop&q=80",
                "scenes": [
                    {"timestamp": "00:18:42", "title": "Leaving Earth", "mood": "Space & Cosmos / 太空星际"},
                    {"timestamp": "01:05:14", "title": "Water Planet Tidal Wave", "mood": "Epic Tension / 惊心动魄"},
                    {"timestamp": "02:21:05", "title": "Entering the Tesseract", "mood": "Higher Dimensions / 五维时空"}
                ]
            },
            {
                "assetId": "film_blade_runner_2049",
                "title": "Blade Runner 2049",
                "year": 2017,
                "edition": "Theatrical Cut",
                "quality": "4K UHD",
                "hdr": "HDR10",
                "audio": "DTS-HD MA",
                "plot": "Young Blade Runner K's discovery of a long-buried secret leads him to track down former Blade Runner Rick Deckard.",
                "poster": "https://images.unsplash.com/photo-1518709268805-4e9042af9f23?w=600&auto=format&fit=crop&q=80",
                "scenes": [
                    {"timestamp": "00:08:30", "title": "Cyberpunk Rain Walk", "mood": "Neon Rain Night / 赛博雨夜"},
                    {"timestamp": "00:54:12", "title": "Memory Lab Simulation", "mood": "Warm Nostalgia / 记忆幻境"}
                ]
            }
        ],
        "photos": [
            {
                "assetId": "photo_grey_heron",
                "title": "Grey Heron at Sunrise",
                "filename": "photo_grey_heron.jpg",
                "camera": "Sony ILCE-7RM5 (A7R V)",
                "lens": "FE 70-200mm F2.8 GM OSS II",
                "iso": 200,
                "aperture": "f/4.0",
                "shutter": "1/1000s",
                "hasRaw": True,
                "isBurstLead": True,
                "species": "Ardea cinerea",
                "speciesZH": "苍鹭",
                "confidence": 0.998,
                "url": "App/Resources/photo_grey_heron.jpg"
            },
            {
                "assetId": "photo_kingfisher",
                "title": "Common Kingfisher Diving",
                "filename": "DSC09576.ARW",
                "camera": "Sony ILCE-7RM5 (A7R V)",
                "lens": "FE 200-600mm F5.6-6.3 G OSS",
                "iso": 800,
                "aperture": "f/6.3",
                "shutter": "1/2500s",
                "hasRaw": True,
                "isBurstLead": False,
                "species": "Alcedo atthis",
                "speciesZH": "普通翠鸟",
                "confidence": 0.942,
                "url": "App/Resources/photo_grey_heron.jpg"
            }
        ],
        "anime": [
            {
                "id": "series_bleach",
                "title": "BLEACH 死神 (Bleach)",
                "originalTitle": "BLEACH",
                "creator": "Tite Kubo (久保带人)",
                "seasonsCount": 16,
                "episodesCount": 366,
                "status": "Archived (完结 / 千年血战篇连续中)",
                "genre": "热血 / 灵异 / 奇幻 / 斩魄刀",
                "poster": "https://images.unsplash.com/photo-1578632767115-351597cf2477?w=600&auto=format&fit=crop&q=80",
                "episodes": [
                    {"episodeNumber": 1, "title": "死神になっちゃった日 (成为死神之日)", "duration": "24:12", "audio": "FLAC 2.0 (Japanese)", "sub": "ASS 特效双语"},
                    {"episodeNumber": 2, "title": "死神のお仕事 (死神的工作)", "duration": "23:55", "audio": "FLAC 2.0 (Japanese)", "sub": "ASS 特效双语"},
                    {"episodeNumber": 3, "title": "兄の想い、妹の想い (哥哥的心愿，妹妹的心愿)", "duration": "24:05", "audio": "FLAC 2.0 (Japanese)", "sub": "ASS 特效双语"},
                    {"episodeNumber": 367, "title": "千年血战篇：THE BLOOD WARFARE", "duration": "24:30", "audio": "TrueHD 5.1 (Japanese)", "sub": "ASS 4K 压制特效"}
                ]
            },
            {
                "id": "series_cyberpunk_edgerunners",
                "title": "赛博朋克：边缘行者 (Cyberpunk: Edgerunners)",
                "originalTitle": "Cyberpunk: Edgerunners",
                "creator": "Studio Trigger / CD PROJEKT RED",
                "seasonsCount": 1,
                "episodesCount": 10,
                "status": "Limited Series (完结)",
                "genre": "赛博朋克 / 科幻 / 动作",
                "poster": "https://images.unsplash.com/photo-1542751371-adc38448a05e?w=600&auto=format&fit=crop&q=80",
                "episodes": [
                    {"episodeNumber": 1, "title": "City of Dreams", "duration": "24:00", "audio": "Dolby Atmos 5.1", "sub": "SRT 简英双语"},
                    {"episodeNumber": 10, "title": "My Moon My Man", "duration": "25:40", "audio": "Dolby Atmos 5.1", "sub": "SRT 简英双语"}
                ]
            }
        ],
        "music": [
            {
                "id": "album_hk_classics",
                "title": "香港黄金八零年代：留声经典",
                "artist": "李克勤 / 陈百强 / BEYOND",
                "year": 1989,
                "genre": "华语流行 / 模拟黑胶母带",
                "format": "FLAC 96kHz / 24-bit",
                "cover": "https://images.unsplash.com/photo-1539185441755-769473a23570?w=600&auto=format&fit=crop&q=80",
                "tracks": [
                    {"trackNo": 1, "title": "月半小夜曲 (Moonlight Serenade)", "artist": "李克勤", "duration": "04:52", "sampleRate": "96.0 kHz", "bitDepth": "24-bit"},
                    {"trackNo": 2, "title": "一生何求 (What More In Life)", "artist": "陈百强", "duration": "04:45", "sampleRate": "96.0 kHz", "bitDepth": "24-bit"},
                    {"trackNo": 3, "title": "光辉岁月 (Glorious Years)", "artist": "BEYOND", "duration": "05:02", "sampleRate": "96.0 kHz", "bitDepth": "24-bit"}
                ]
            },
            {
                "id": "album_city_pop_1984",
                "title": "Tokyo 1984 City Pop Master Session",
                "artist": "Miki Matsubara / Mariya Takeuchi",
                "year": 1984,
                "genre": "City Pop / 180g Heavyweight Vinyl",
                "format": "DSD64 2.8MHz Direct Stream",
                "cover": "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80",
                "tracks": [
                    {"trackNo": 1, "title": "Stay with Me (真夜中のドア)", "artist": "松原みき", "duration": "05:12", "sampleRate": "DSD 2.8MHz", "bitDepth": "1-bit"},
                    {"trackNo": 2, "title": "Plastic Love (プラスティック・ラブ)", "artist": "竹内まりや", "duration": "04:55", "sampleRate": "DSD 2.8MHz", "bitDepth": "1-bit"}
                ]
            },
            {
                "id": "album_zimmer_soundscapes",
                "title": "Cinematic Soundscapes: Interstellar & Beyond",
                "artist": "Hans Zimmer",
                "year": 2014,
                "genre": "电影原声 / 96kHz 24bit Hi-Res",
                "format": "PCM 192kHz / 24-bit",
                "cover": "https://images.unsplash.com/photo-1506703719100-a0f3a48c0f86?w=600&auto=format&fit=crop&q=80",
                "tracks": [
                    {"trackNo": 1, "title": "Cornfield Chase", "artist": "Hans Zimmer", "duration": "02:06", "sampleRate": "192.0 kHz", "bitDepth": "24-bit"},
                    {"trackNo": 2, "title": "Time (Inception Master Recording)", "artist": "Hans Zimmer", "duration": "04:35", "sampleRate": "192.0 kHz", "bitDepth": "24-bit"},
                    {"trackNo": 3, "title": "Stay (Organ & String Suite)", "artist": "Hans Zimmer", "duration": "06:52", "sampleRate": "192.0 kHz", "bitDepth": "24-bit"}
                ]
            }
        ],
        "quotes": [
            {
                "id": "quote_interstellar_gentle",
                "film": "Interstellar",
                "year": 2014,
                "timestamp": "00:43:21",
                "speaker": "Professor Brand (Michael Caine)",
                "textEn": "Do not go gentle into that good night; Old age should burn and rave at close of day; Rage, rage against the dying of the light.",
                "textZh": "不要温和地走进那个良夜，白昼将尽，暮年仍应燃烧咆哮；怒斥，怒斥光明的消逝。",
                "badge": "Verbatim Quote (逐字经典台词)",
                "poster": "https://images.unsplash.com/photo-1506703719100-a0f3a48c0f86?w=600&auto=format&fit=crop&q=80"
            },
            {
                "id": "quote_blade_runner_tears",
                "film": "Blade Runner 2049",
                "year": 2017,
                "timestamp": "01:52:10",
                "speaker": "Rick Deckard (Harrison Ford)",
                "textEn": "I know what's real... All those moments will be lost in time, like tears in rain.",
                "textZh": "我深知什么是真实……所有这些瞬间都将消逝于时光之中，一如雨中的泪水。",
                "badge": "Cross-Cue Dialogue (跨字幕行经典)",
                "poster": "https://images.unsplash.com/photo-1518709268805-4e9042af9f23?w=600&auto=format&fit=crop&q=80"
            },
            {
                "id": "quote_bleach_zanpakuto",
                "film": "BLEACH 死神",
                "year": 2004,
                "timestamp": "00:14:35",
                "speaker": "黑崎一护 (Ichigo Kurosaki)",
                "textEn": "If I don't wield the sword, I can't protect you. If I keep wielding the sword, I can't embrace you.",
                "textZh": "如果我手中没有剑，我就无法保护你；如果我一直握着剑，我就无法抱紧你。",
                "badge": "Anime Monologue (动漫灵魂独白)",
                "poster": "https://images.unsplash.com/photo-1578632767115-351597cf2477?w=600&auto=format&fit=crop&q=80"
            }
        ],
        "creators": [
            {
                "name": "Christopher Nolan (克里斯托弗·诺兰)",
                "role": "Director / 导演",
                "worksCount": 8,
                "topGenres": ["Sci-Fi / 科幻", "Mystery / 悬疑", "Time Distortion / 奇幻"],
                "notableWorks": ["Interstellar", "Inception", "Oppenheimer", "Tenet"]
            },
            {
                "name": "Denis Villeneuve (丹尼斯·维伦纽瓦)",
                "role": "Director / 导演",
                "worksCount": 6,
                "topGenres": ["Sci-Fi / 科幻", "Cyberpunk / 赛博朋克", "Drama / 剧情"],
                "notableWorks": ["Blade Runner 2049", "Dune", "Arrival", "Sicario"]
            },
            {
                "name": "Hans Zimmer (汉斯·季默)",
                "role": "Composer / 配乐大师",
                "worksCount": 24,
                "topGenres": ["Orchestral / 管弦交响", "Electronic / 氛围电子"],
                "notableWorks": ["Interstellar OST", "Inception OST", "Dune OST", "The Dark Knight"]
            },
            {
                "name": "Tite Kubo (久保带人)",
                "role": "Manga Creator / 漫画家",
                "worksCount": 3,
                "topGenres": ["Action / 热血", "Supernatural / 斩魄刀奇幻"],
                "notableWorks": ["BLEACH 死神", "Burn The Witch", "Zombiepowder"]
            }
        ],
        "travelPins": [
            {"name": "Tokyo (东京)", "country": "Japan", "flag": "🇯🇵", "lat": 35.6762, "lng": 139.6503, "photoCount": 142, "highlight": "Shibuya & Akihabara Night Street"},
            {"name": "Kyoto (京都)", "country": "Japan", "flag": "🇯🇵", "lat": 35.0116, "lng": 135.7681, "photoCount": 98, "highlight": "Fushimi Inari & Arashiyama Bamboo"},
            {"name": "Mount Fuji (富士山)", "country": "Japan", "flag": "🇯🇵", "lat": 35.3606, "lng": 138.7274, "photoCount": 54, "highlight": "Lake Kawaguchiko Sunrise"},
            {"name": "Beijing (北京)", "country": "China", "flag": "🇨🇳", "lat": 39.9042, "lng": 116.4074, "photoCount": 186, "highlight": "Forbidden City & Summer Palace Birds"},
            {"name": "Paris (巴黎)", "country": "France", "flag": "🇫🇷", "lat": 48.8566, "lng": 2.3522, "photoCount": 76, "highlight": "Seine River & Louvre Architecture"},
            {"name": "Reykjavik (雷克雅未克)", "country": "Iceland", "flag": "🇮🇸", "lat": 64.1466, "lng": -21.9426, "photoCount": 62, "highlight": "Aurora Borealis & Glacial Waterfalls"}
        ],
        "transcodePresets": [
            {"id": "p_4k_1080p_hevc", "name": "4K HDR -> 1080p SDR (HEVC / NVENC / QSV)", "codec": "H.265 / HEVC", "bitrate": "8 Mbps", "savings": "75% Space Reduction", "accel": "DirectML / Intel QSV / NVENC"},
            {"id": "p_remux_mp4", "name": "Direct Stream Remux (MKV -> MP4)", "codec": "Pass-Through Copy", "bitrate": "Original Bitrate", "savings": "Instantaneous (0% Loss)", "accel": "I/O Zero Copy"},
            {"id": "p_mobile_h264", "name": "Mobile & iPad Optimization (H.264 High@L4.1)", "codec": "H.264 / AVC", "bitrate": "4.5 Mbps", "savings": "Universal Playback", "accel": "DirectX 12 GPU"},
            {"id": "p_audio_flac", "name": "Extract Audiophile Audio Track (Lossless FLAC)", "codec": "FLAC 24-bit", "bitrate": "Lossless", "savings": "Audio Only Extractor", "accel": "CPU Multi-Thread"},
            {"id": "p_av1_efficient", "name": "AV1 Ultra-Dense Efficiency Archive", "codec": "AV1 (AOM / SVT-AV1)", "bitrate": "3.5 Mbps", "savings": "85% Space Reduction", "accel": "Next-Gen Hardware Encoder"}
        ],
        "networkServers": [
            {"id": "srv_nas_smb", "type": "SMB / Windows Share", "name": "Main Media NAS (Synology DS923+)", "url": "\\\\192.168.1.100\\MediaLibrary", "status": "ONLINE", "readOnly": True, "assets": 8420},
            {"id": "srv_immich", "type": "Immich Cloud Photo Server", "name": "Immich Production Instance", "url": "http://192.168.1.120:2283", "status": "SYNCED", "readOnly": True, "assets": 4820},
            {"id": "srv_webdav", "type": "WebDAV HTTPS Mount", "name": "Remote Archive Vault", "url": "https://dav.localcloud.lan:5006", "status": "ONLINE", "readOnly": True, "assets": 1250},
            {"id": "srv_feiniu", "type": "Feiniu fnOS 飞牛影视", "name": "fnOS Living Room Media Hub", "url": "http://192.168.1.150:8000", "status": "STANDBY", "readOnly": True, "assets": 2100}
        ]
    }
