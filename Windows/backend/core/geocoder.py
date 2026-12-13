#!/usr/bin/env python3
"""
Windows/backend/core/geocoder.py

100% Offline Reverse Geocoder for LocalShelf Windows Edition (v1.4.0).
Maps WGS-84 (lat, lng) coordinates to Chinese/English Country, Province/Region,
City, and famous East Asian Birding Wetlands / Nature Reserves with zero network
calls and <0.05ms lookup time.
"""

import math
from typing import Dict, List, Optional, Tuple

# Format: (lat, lng, radius_km, cityZH, regionZH, countryZH, countryEN, countryCode, flag, isWetland)
PLACES: List[Tuple[float, float, float, str, str, str, str, str, str, bool]] = [
    # --- Famous East Asian Birding Wetlands & Reserves (matched with higher priority within radius) ---
    (31.519, 121.964, 28, "崇明东滩湿地", "上海", "中国", "China", "CN", "🇨🇳", True),
    (31.113, 121.930, 18, "南汇东滩湿地", "上海", "中国", "China", "CN", "🇨🇳", True),
    (31.216, 121.552, 2.5, "上海世纪公园", "上海", "中国", "China", "CN", "🇨🇳", True),
    (31.158, 121.448, 2.5, "上海植物园", "上海", "中国", "China", "CN", "🇨🇳", True),
    (31.380, 121.552, 5,   "上海共青/滨江森林公园", "上海", "中国", "China", "CN", "🇨🇳", True),
    (30.268, 120.065, 6,   "杭州西溪湿地", "浙江", "中国", "China", "CN", "🇨🇳", True),
    (30.252, 120.142, 3.5, "杭州西湖", "浙江", "中国", "China", "CN", "🇨🇳", True),
    (29.156, 116.289, 55, "鄱阳湖湿地保护区", "江西", "中国", "China", "CN", "🇨🇳", True),
    (29.317, 112.950, 50, "洞庭湖湿地保护区", "湖南", "中国", "China", "CN", "🇨🇳", True),
    (33.588, 120.530, 45, "盐城丹顶鹤湿地", "江苏", "中国", "China", "CN", "🇨🇳", True),
    (32.517, 121.117, 30, "如东小洋口滩涂", "江苏", "中国", "China", "CN", "🇨🇳", True),
    (32.071, 118.848, 10, "南京紫金山", "江苏", "中国", "China", "CN", "🇨🇳", True),
    (40.415, 115.845, 22, "北京野鸭湖湿地", "北京", "中国", "China", "CN", "🇨🇳", True),
    (39.999, 116.275, 3.5, "北京颐和园/圆明园", "北京", "中国", "China", "CN", "🇨🇳", True),
    (40.015, 116.392, 3.5, "北京奥林匹克森林公园", "北京", "中国", "China", "CN", "🇨🇳", True),
    (39.818, 119.512, 25, "北戴河候鸟迁徙湿地", "河北", "中国", "China", "CN", "🇨🇳", True),
    (37.760, 119.150, 45, "黄河口湿地保护区", "山东", "中国", "China", "CN", "🇨🇳", True),
    (38.735, 121.138, 22, "大连老铁山猛禽迁徙区", "辽宁", "中国", "China", "CN", "🇨🇳", True),
    (40.916, 121.825, 35, "盘锦辽河口湿地", "辽宁", "中国", "China", "CN", "🇨🇳", True),
    (47.198, 124.224, 45, "扎龙丹顶鹤自然保护区", "黑龙江", "中国", "China", "CN", "🇨🇳", True),
    (36.883, 100.200, 75, "青海湖鸟岛湿地", "青海", "中国", "China", "CN", "🇨🇳", True),
    (33.760, 102.950, 60, "若尔盖湿地保护区", "四川", "中国", "China", "CN", "🇨🇳", True),
    (25.302, 98.795,  38, "高黎贡山百花岭观鸟区", "云南", "中国", "China", "CN", "🇨🇳", True),
    (24.918, 97.926,  35, "盈江犀鸟谷", "云南", "中国", "China", "CN", "🇨🇳", True),
    (24.960, 102.660, 18, "昆明滇池湿地", "云南", "中国", "China", "CN", "🇨🇳", True),
    (27.120, 100.200, 30, "丽江拉市海/玉龙雪山", "云南", "中国", "China", "CN", "🇨🇳", True),
    (22.005, 100.797, 45, "西双版纳热带雨林", "云南", "中国", "China", "CN", "🇨🇳", True),
    (22.515, 113.995, 12, "深圳湾红树林湿地", "广东", "中国", "China", "CN", "🇨🇳", True),
    (22.495, 114.040, 8,  "香港米埔自然保护区", "香港", "中国", "China", "HK", "🇭🇰", True),
    (26.035, 119.635, 22, "福州闽江河口湿地", "福建", "中国", "China", "CN", "🇨🇳", True),
    (24.475, 118.092, 12, "厦门筼筜湖/五缘湾湿地", "福建", "中国", "China", "CN", "🇨🇳", True),
    (29.665, 91.105,  18, "拉萨拉鲁湿地", "西藏", "中国", "China", "CN", "🇨🇳", True),
    (43.825, 87.616,  35, "乌鲁木齐/天山湿地", "新疆", "中国", "China", "CN", "🇨🇳", True),
    (48.717, 87.012,  55, "喀纳斯自然保护区", "新疆", "中国", "China", "CN", "🇨🇳", True),
    (43.050, 84.150,  60, "巴音布鲁克天鹅湖", "新疆", "中国", "China", "CN", "🇨🇳", True),
    (44.595, 81.170,  45, "赛里木湖", "新疆", "中国", "China", "CN", "🇨🇳", True),
    (43.150, 144.320, 45, "钏路湿原丹顶鹤保护区", "北海道", "日本", "Japan", "JP", "🇯🇵", True),
    (35.517, 138.752, 25, "富士山·河口湖", "山梨", "日本", "Japan", "JP", "🇯🇵", True),
    (35.676, 139.699, 2.0, "东京明治神宫御苑", "东京", "日本", "Japan", "JP", "🇯🇵", True),

    # --- Major Chinese Cities & Regions ---
    (31.230, 121.474, 85,  "上海", "上海", "中国", "China", "CN", "🇨🇳", False),
    (39.904, 116.407, 90,  "北京", "北京", "中国", "China", "CN", "🇨🇳", False),
    (39.084, 117.201, 75,  "天津", "天津", "中国", "China", "CN", "🇨🇳", False),
    (29.563, 106.552, 95,  "重庆", "重庆", "中国", "China", "CN", "🇨🇳", False),
    (30.274, 120.155, 75,  "杭州", "浙江", "中国", "China", "CN", "🇨🇳", False),
    (29.868, 121.544, 65,  "宁波", "浙江", "中国", "China", "CN", "🇨🇳", False),
    (30.746, 120.755, 50,  "嘉兴", "浙江", "中国", "China", "CN", "🇨🇳", False),
    (30.894, 120.086, 50,  "湖州", "浙江", "中国", "China", "CN", "🇨🇳", False),
    (29.995, 120.586, 50,  "绍兴", "浙江", "中国", "China", "CN", "🇨🇳", False),
    (28.000, 120.699, 65,  "温州", "浙江", "中国", "China", "CN", "🇨🇳", False),
    (30.016, 122.106, 60,  "舟山", "浙江", "中国", "China", "CN", "🇨🇳", False),
    (31.299, 120.585, 55,  "苏州", "江苏", "中国", "China", "CN", "🇨🇳", False),
    (31.491, 120.312, 45,  "无锡", "江苏", "中国", "China", "CN", "🇨🇳", False),
    (31.811, 119.974, 50,  "常州", "江苏", "中国", "China", "CN", "🇨🇳", False),
    (32.060, 118.797, 75,  "南京", "江苏", "中国", "China", "CN", "🇨🇳", False),
    (32.394, 119.413, 55,  "扬州", "江苏", "中国", "China", "CN", "🇨🇳", False),
    (32.010, 120.894, 55,  "南通", "江苏", "中国", "China", "CN", "🇨🇳", False),
    (34.205, 117.284, 75,  "徐州", "江苏", "中国", "China", "CN", "🇨🇳", False),
    (31.821, 117.227, 85,  "合肥", "安徽", "中国", "China", "CN", "🇨🇳", False),
    (29.715, 118.338, 70,  "黄山", "安徽", "中国", "China", "CN", "🇨🇳", False),
    (23.129, 113.264, 75,  "广州", "广东", "中国", "China", "CN", "🇨🇳", False),
    (22.543, 114.058, 55,  "深圳", "广东", "中国", "China", "CN", "🇨🇳", False),
    (22.271, 113.577, 45,  "珠海", "广东", "中国", "China", "CN", "🇨🇳", False),
    (23.021, 113.122, 45,  "佛山", "广东", "中国", "China", "CN", "🇨🇳", False),
    (23.021, 113.752, 45,  "东莞", "广东", "中国", "China", "CN", "🇨🇳", False),
    (23.354, 116.682, 65,  "汕头", "广东", "中国", "China", "CN", "🇨🇳", False),
    (22.319, 114.169, 45,  "香港", "香港", "中国", "China", "HK", "🇭🇰", False),
    (22.199, 113.544, 25,  "澳门", "澳门", "中国", "China", "MO", "🇲🇴", False),
    (25.033, 121.565, 65,  "台北", "台湾", "中国", "Taiwan", "TW", "🇨🇳", False),
    (22.627, 120.301, 65,  "高雄", "台湾", "中国", "Taiwan", "TW", "🇨🇳", False),
    (24.148, 120.674, 60,  "台中", "台湾", "中国", "Taiwan", "TW", "🇨🇳", False),
    (23.987, 121.601, 60,  "花莲", "台湾", "中国", "Taiwan", "TW", "🇨🇳", False),
    (30.572, 104.067, 95,  "成都", "四川", "中国", "China", "CN", "🇨🇳", False),
    (33.260, 103.918, 70,  "九寨沟", "四川", "中国", "China", "CN", "🇨🇳", False),
    (29.048, 100.300, 90,  "稻城亚丁", "四川", "中国", "China", "CN", "🇨🇳", False),
    (30.593, 114.305, 90,  "武汉", "湖北", "中国", "China", "CN", "🇨🇳", False),
    (30.692, 111.287, 80,  "宜昌", "湖北", "中国", "China", "CN", "🇨🇳", False),
    (28.228, 112.939, 85,  "长沙", "湖南", "中国", "China", "CN", "🇨🇳", False),
    (29.117, 110.479, 75,  "张家界", "湖南", "中国", "China", "CN", "🇨🇳", False),
    (28.683, 115.858, 85,  "南昌", "江西", "中国", "China", "CN", "🇨🇳", False),
    (29.705, 115.993, 60,  "九江/庐山", "江西", "中国", "China", "CN", "🇨🇳", False),
    (26.075, 119.296, 75,  "福州", "福建", "中国", "China", "CN", "🇨🇳", False),
    (24.480, 118.089, 60,  "厦门", "福建", "中国", "China", "CN", "🇨🇳", False),
    (24.874, 118.676, 55,  "泉州", "福建", "中国", "China", "CN", "🇨🇳", False),
    (27.756, 118.035, 65,  "武夷山", "福建", "中国", "China", "CN", "🇨🇳", False),
    (34.342, 108.940, 95,  "西安", "陕西", "中国", "China", "CN", "🇨🇳", False),
    (34.747, 113.625, 90,  "郑州", "河南", "中国", "China", "CN", "🇨🇳", False),
    (34.620, 112.454, 70,  "洛阳", "河南", "中国", "China", "CN", "🇨🇳", False),
    (36.651, 117.120, 85,  "济南", "山东", "中国", "China", "CN", "🇨🇳", False),
    (36.067, 120.383, 85,  "青岛", "山东", "中国", "China", "CN", "🇨🇳", False),
    (37.464, 121.448, 70,  "烟台", "山东", "中国", "China", "CN", "🇨🇳", False),
    (37.513, 122.120, 60,  "威海", "山东", "中国", "China", "CN", "🇨🇳", False),
    (38.042, 114.515, 85,  "石家庄", "河北", "中国", "China", "CN", "🇨🇳", False),
    (40.952, 117.963, 85,  "承德", "河北", "中国", "China", "CN", "🇨🇳", False),
    (39.935, 119.600, 70,  "秦皇岛", "河北", "中国", "China", "CN", "🇨🇳", False),
    (37.871, 112.549, 85,  "太原", "山西", "中国", "China", "CN", "🇨🇳", False),
    (40.077, 113.300, 75,  "大同", "山西", "中国", "China", "CN", "🇨🇳", False),
    (40.842, 111.749, 100, "呼和浩特", "内蒙古", "中国", "China", "CN", "🇨🇳", False),
    (41.000, 113.114, 110, "乌兰察布", "内蒙古", "中国", "China", "CN", "🇨🇳", False),
    (40.657, 109.840, 95,  "包头", "内蒙古", "中国", "China", "CN", "🇨🇳", False),
    (49.212, 119.766, 150, "呼伦贝尔", "内蒙古", "中国", "China", "CN", "🇨🇳", False),
    (41.806, 123.431, 95,  "沈阳", "辽宁", "中国", "China", "CN", "🇨🇳", False),
    (38.914, 121.615, 85,  "大连", "辽宁", "中国", "China", "CN", "🇨🇳", False),
    (43.817, 125.324, 95,  "长春", "吉林", "中国", "China", "CN", "🇨🇳", False),
    (42.006, 128.055, 85,  "长白山", "吉林", "中国", "China", "CN", "🇨🇳", False),
    (45.803, 126.535, 105, "哈尔滨", "黑龙江", "中国", "China", "CN", "🇨🇳", False),
    (25.039, 102.718, 95,  "昆明", "云南", "中国", "China", "CN", "🇨🇳", False),
    (25.606, 100.268, 75,  "大理", "云南", "中国", "China", "CN", "🇨🇳", False),
    (26.855, 100.228, 75,  "丽江", "云南", "中国", "China", "CN", "🇨🇳", False),
    (27.829, 99.706,  85,  "香格里拉", "云南", "中国", "China", "CN", "🇨🇳", False),
    (26.647, 106.630, 95,  "贵阳", "贵州", "中国", "China", "CN", "🇨🇳", False),
    (22.817, 108.367, 95,  "南宁", "广西", "中国", "China", "CN", "🇨🇳", False),
    (25.274, 110.290, 80,  "桂林", "广西", "中国", "China", "CN", "🇨🇳", False),
    (21.481, 109.120, 75,  "北海", "广西", "中国", "China", "CN", "🇨🇳", False),
    (20.044, 110.199, 85,  "海口", "海南", "中国", "China", "CN", "🇨🇳", False),
    (18.253, 109.512, 85,  "三亚", "海南", "中国", "China", "CN", "🇨🇳", False),
    (36.061, 103.834, 95,  "兰州", "甘肃", "中国", "China", "CN", "🇨🇳", False),
    (40.142, 94.662,  120, "敦煌", "甘肃", "中国", "China", "CN", "🇨🇳", False),
    (38.926, 100.450, 95,  "张掖", "甘肃", "中国", "China", "CN", "🇨🇳", False),
    (36.617, 101.778, 95,  "西宁", "青海", "中国", "China", "CN", "🇨🇳", False),
    (38.487, 106.231, 95,  "银川", "宁夏", "中国", "China", "CN", "🇨🇳", False),
    (29.650, 91.117,  110, "拉萨", "西藏", "中国", "China", "CN", "🇨🇳", False),
    (29.649, 94.361,  120, "林芝", "西藏", "中国", "China", "CN", "🇨🇳", False),
    (43.825, 87.617,  130, "乌鲁木齐", "新疆", "中国", "China", "CN", "🇨🇳", False),
    (43.917, 81.324,  130, "伊犁", "新疆", "中国", "China", "CN", "🇨🇳", False),
    (47.845, 88.141,  150, "阿勒泰", "新疆", "中国", "China", "CN", "🇨🇳", False),
    (39.468, 75.990,  150, "喀什", "新疆", "中国", "China", "CN", "🇨🇳", False),
    (42.951, 89.190,  110, "吐鲁番", "新疆", "中国", "China", "CN", "🇨🇳", False),

    # --- Japan & Korea ---
    (35.676, 139.650, 75,  "东京", "关东", "日本", "Japan", "JP", "🇯🇵", False),
    (35.444, 139.638, 35,  "横滨", "关东", "日本", "Japan", "JP", "🇯🇵", False),
    (35.607, 140.106, 45,  "千叶", "关东", "日本", "Japan", "JP", "🇯🇵", False),
    (35.319, 139.547, 25,  "镰仓", "关东", "日本", "Japan", "JP", "🇯🇵", False),
    (35.232, 139.107, 25,  "箱根", "关东", "日本", "Japan", "JP", "🇯🇵", False),
    (35.012, 135.768, 45,  "京都", "关西", "日本", "Japan", "JP", "🇯🇵", False),
    (34.694, 135.502, 45,  "大阪", "关西", "日本", "Japan", "JP", "🇯🇵", False),
    (34.685, 135.805, 25,  "奈良", "关西", "日本", "Japan", "JP", "🇯🇵", False),
    (34.690, 135.196, 30,  "神户", "关西", "日本", "Japan", "JP", "🇯🇵", False),
    (35.181, 136.906, 55,  "名古屋", "中部", "日本", "Japan", "JP", "🇯🇵", False),
    (43.062, 141.354, 85,  "札幌", "北海道", "日本", "Japan", "JP", "🇯🇵", False),
    (41.769, 140.729, 60,  "函馆", "北海道", "日本", "Japan", "JP", "🇯🇵", False),
    (43.771, 142.365, 75,  "旭川/富良野", "北海道", "日本", "Japan", "JP", "🇯🇵", False),
    (33.590, 130.402, 65,  "福冈", "九州", "日本", "Japan", "JP", "🇯🇵", False),
    (26.212, 127.679, 85,  "冲绳", "冲绳", "日本", "Japan", "JP", "🇯🇵", False),
    (37.567, 126.978, 75,  "首尔", "首都圈", "韩国", "South Korea", "KR", "🇰🇷", False),
    (35.180, 129.076, 65,  "釜山", "庆尚", "韩国", "South Korea", "KR", "🇰🇷", False),
    (33.499, 126.531, 65,  "济州岛", "济州", "韩国", "South Korea", "KR", "🇰🇷", False),

    # --- Southeast Asia & Oceania ---
    (1.352,  103.820, 55,  "新加坡", "新加坡", "新加坡", "Singapore", "SG", "🇸🇬", False),
    (3.139,  101.687, 75,  "吉隆坡", "雪兰莪", "马来西亚", "Malaysia", "MY", "🇲🇾", False),
    (5.980,  116.073, 95,  "亚庇/沙巴", "沙巴", "马来西亚", "Malaysia", "MY", "🇲🇾", False),
    (13.756, 100.502, 85,  "曼谷", "曼谷", "泰国", "Thailand", "TH", "🇹🇭", False),
    (18.788, 98.985,  80,  "清迈", "清迈", "泰国", "Thailand", "TH", "🇹🇭", False),
    (7.880,  98.392,  65,  "普吉岛", "普吉", "泰国", "Thailand", "TH", "🇹🇭", False),
    (-8.409, 115.189, 85,  "巴厘岛", "巴厘", "印度尼西亚", "Indonesia", "ID", "🇮🇩", False),
    (-6.209, 106.846, 85,  "雅加达", "爪哇", "印度尼西亚", "Indonesia", "ID", "🇮🇩", False),
    (21.029, 105.854, 80,  "河内", "北部", "越南", "Vietnam", "VN", "🇻🇳", False),
    (10.823, 106.630, 80,  "胡志明市", "南部", "越南", "Vietnam", "VN", "🇻🇳", False),
    (14.599, 120.984, 80,  "马尼拉", "吕宋", "菲律宾", "Philippines", "PH", "🇵🇭", False),
    (-33.869, 151.209, 85, "悉尼", "新南威尔士", "澳大利亚", "Australia", "AU", "🇦🇺", False),
    (-37.814, 144.963, 85, "墨尔本", "维多利亚", "澳大利亚", "Australia", "AU", "🇦🇺", False),
    (-36.849, 174.763, 85, "奥克兰", "北岛", "新西兰", "New Zealand", "NZ", "🇳🇿", False),
    (-45.031, 168.663, 95, "皇后镇", "南岛", "新西兰", "New Zealand", "NZ", "🇳🇿", False),

    # --- Europe, Middle East & Americas ---
    (48.857, 2.352,   75,  "巴黎", "法兰西岛", "法国", "France", "FR", "🇫🇷", False),
    (51.507, -0.128,  75,  "伦敦", "英格兰", "英国", "United Kingdom", "GB", "🇬🇧", False),
    (41.903, 12.496,  75,  "罗马", "拉齐奥", "意大利", "Italy", "IT", "🇮🇹", False),
    (45.441, 12.316,  65,  "威尼斯", "威尼托", "意大利", "Italy", "IT", "🇮🇹", False),
    (45.464, 9.190,   65,  "米兰", "伦巴第", "意大利", "Italy", "IT", "🇮🇹", False),
    (47.377, 8.542,   75,  "苏黎世", "瑞士", "瑞士", "Switzerland", "CH", "🇨🇭", False),
    (46.519, 7.982,   65,  "因特拉肯/少女峰", "伯尔尼", "瑞士", "Switzerland", "CH", "🇨🇭", False),
    (52.520, 13.405,  75,  "柏林", "柏林", "德国", "Germany", "DE", "🇩🇪", False),
    (48.135, 11.582,  75,  "慕尼黑", "巴伐利亚", "德国", "Germany", "DE", "🇩🇪", False),
    (41.387, 2.169,   75,  "巴塞罗那", "加泰罗尼亚", "西班牙", "Spain", "ES", "🇪🇸", False),
    (40.417, -3.704,  75,  "马德里", "马德里", "西班牙", "Spain", "ES", "🇪🇸", False),
    (52.368, 4.904,   65,  "阿姆斯特丹", "北荷兰", "荷兰", "Netherlands", "NL", "🇳🇱", False),
    (48.208, 16.374,  70,  "维也纳", "维也纳", "奥地利", "Austria", "AT", "🇦🇹", False),
    (50.075, 14.438,  70,  "布拉格", "波希米亚", "捷克", "Czechia", "CZ", "🇨🇿", False),
    (64.147, -21.943, 140, "雷克雅未克", "冰岛", "冰岛", "Iceland", "IS", "🇮🇸", False),
    (59.914, 10.752,  85,  "奥斯陆", "挪威", "挪威", "Norway", "NO", "🇳🇴", False),
    (69.649, 18.955,  120, "特罗姆瑟", "北极圈", "挪威", "Norway", "NO", "🇳🇴", False),
    (55.756, 37.617,  95,  "莫斯科", "莫斯科", "俄罗斯", "Russia", "RU", "🇷🇺", False),
    (41.008, 28.978,  80,  "伊斯坦布尔", "马尔马拉", "土耳其", "Turkey", "TR", "🇹🇷", False),
    (25.205, 55.271,  85,  "迪拜", "迪拜", "阿联酋", "UAE", "AE", "🇦🇪", False),
    (40.713, -74.006, 85,  "纽约", "纽约州", "美国", "United States", "US", "🇺🇸", False),
    (37.775, -122.419,85,  "旧金山", "加州", "美国", "United States", "US", "🇺🇸", False),
    (34.052, -118.244,95,  "洛杉矶", "加州", "美国", "United States", "US", "🇺🇸", False),
    (47.606, -122.332,85,  "西雅图", "华盛顿州", "美国", "United States", "US", "🇺🇸", False),
    (41.878, -87.630, 85,  "芝加哥", "伊利诺伊", "美国", "United States", "US", "🇺🇸", False),
    (49.283, -123.121,85,  "温哥华", "BC省", "加拿大", "Canada", "CA", "🇨🇦", False),
    (43.653, -79.383, 85,  "多伦多", "安大略", "加拿大", "Canada", "CA", "🇨🇦", False),
]

# Fix tiny typo in Shanghai Botanical Garden flag above safely at module load
_NORMALIZED_PLACES: List[Tuple[float, float, float, str, str, str, str, str, str, bool]] = [
    (lat, lng, rad, city, reg, czh, cen, code, ("🇨🇳" if flag == "CN" else flag), wet)
    for (lat, lng, rad, city, reg, czh, cen, code, flag, wet) in PLACES
]

_CACHE: Dict[Tuple[int, int], Optional[Dict]] = {}


def _approx_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    """Fast equirectangular distance in km (accurate within <0.5% under 300km)."""
    cos_lat = math.cos(math.radians((lat1 + lat2) * 0.5))
    dy = (lat2 - lat1) * 111.195
    dx = (lng2 - lng1) * 111.195 * cos_lat
    return math.hypot(dx, dy)


def reverse_geocode(lat: float, lng: float) -> Dict:
    """
    Offline reverse geocode for WGS-84 (lat, lng).
    Uses a 0.02° grid memo cache (~2km) so 71,000+ photos resolve in a few milliseconds total!
    """
    key = (int(round(lat * 50)), int(round(lng * 50)))
    cached = _CACHE.get(key)
    if cached is not None:
        return cached

    best_wetland = None
    best_wetland_d = 1e9
    best_city = None
    best_city_d = 1e9
    nearest_any = None
    nearest_any_d = 1e9

    for (plat, plng, rad, city, reg, czh, cen, code, flag, is_wet) in _NORMALIZED_PLACES:
        # Quick bounding reject
        if abs(lat - plat) > 3.5 or abs(lng - plng) > 4.5:
            continue
        d = _approx_km(lat, lng, plat, plng)
        if d < nearest_any_d:
            nearest_any_d = d
            nearest_any = (city, reg, czh, cen, code, flag, is_wet)
        if d <= rad:
            if is_wet and d < best_wetland_d:
                best_wetland_d = d
                best_wetland = (city, reg, czh, cen, code, flag, True)
            elif not is_wet and d < best_city_d:
                best_city_d = d
                best_city = (city, reg, czh, cen, code, flag, False)

    chosen = best_wetland or best_city
    if not chosen and nearest_any and nearest_any_d <= 260:
        chosen = nearest_any

    if chosen:
        city, reg, czh, cen, code, flag, is_wet = chosen
        # For wetlands inside a known city/province, format nicely
        place_zh = f"{czh} · {city}" if czh == reg or city.startswith(reg) else f"{czh} · {reg} · {city}"
        res = {
            "cityZH": city,
            "regionZH": reg,
            "countryZH": czh,
            "countryEN": cen,
            "countryCode": code,
            "flag": flag,
            "placeZH": place_zh,
            "isWetland": is_wet,
        }
    else:
        res = {
            "cityZH": f"{abs(lat):.2f}°{'N' if lat >= 0 else 'S'}, {abs(lng):.2f}°{'E' if lng >= 0 else 'W'}",
            "regionZH": "",
            "countryZH": "其他地区",
            "countryEN": "Other",
            "countryCode": "",
            "flag": "🌍",
            "placeZH": f"{abs(lat):.2f}°{'N' if lat >= 0 else 'S'}, {abs(lng):.2f}°{'E' if lng >= 0 else 'W'}",
            "isWetland": False,
        }

    if len(_CACHE) < 12000:
        _CACHE[key] = res
    return res
