-- User Analytics ย้ายไปอยู่ใน Central Monitor (data/state/search_analytics.db) -> ลบตารางเดิมของ Deploy Manager
DROP TABLE IF EXISTS "SearchEvent";
DROP TABLE IF EXISTS "DailyUserSummary";
DROP TABLE IF EXISTS "DailyUserKeywordSummary";
DROP TABLE IF EXISTS "DailyKeywordSummary";
DROP TABLE IF EXISTS "DailyCategorySummary";
DROP TABLE IF EXISTS "MonthlyUserSummary";
DROP TABLE IF EXISTS "MonthlyKeywordSummary";
DROP TABLE IF EXISTS "SearchDay";
DROP TABLE IF EXISTS "SearchLogCheckpoint";
DROP TABLE IF EXISTS "SearchSyncRun";
