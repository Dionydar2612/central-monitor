-- User Analytics: สถิติการค้นหาจาก Nginx access log (ตารางใหม่ทั้งหมด ไม่แตะตารางเดิม)

-- CreateTable
CREATE TABLE "SearchEvent" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "sourceEventId" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "userKey" TEXT NOT NULL,
    "identity" TEXT NOT NULL,
    "clientIp" TEXT NOT NULL,
    "endpoint" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "originalQuery" TEXT,
    "normalizedQuery" TEXT,
    "jid" TEXT,
    "httpStatus" INTEGER NOT NULL,
    "searchStatus" TEXT NOT NULL,
    "resultCount" INTEGER,
    "responseSize" INTEGER,
    "browser" TEXT,
    "os" TEXT,
    "searchedAt" TEXT NOT NULL,
    "day" TEXT NOT NULL
);

-- CreateIndex
CREATE UNIQUE INDEX "SearchEvent_sourceEventId_key" ON "SearchEvent"("sourceEventId");

-- CreateIndex
CREATE INDEX "SearchEvent_day_idx" ON "SearchEvent"("day");

-- CreateIndex
CREATE INDEX "SearchEvent_userKey_searchedAt_idx" ON "SearchEvent"("userKey", "searchedAt");

-- CreateTable
CREATE TABLE "DailyUserSummary" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "day" TEXT NOT NULL,
    "userKey" TEXT NOT NULL,
    "identity" TEXT NOT NULL,
    "userLabel" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "total" INTEGER NOT NULL,
    "success" INTEGER NOT NULL,
    "noResult" INTEGER NOT NULL,
    "failed" INTEGER NOT NULL,
    "denied" INTEGER NOT NULL,
    "unknown" INTEGER NOT NULL,
    "uniqueKeywords" INTEGER NOT NULL,
    "lastSearchedAt" TEXT NOT NULL
);

-- CreateIndex
CREATE UNIQUE INDEX "DailyUserSummary_day_userKey_kind_key" ON "DailyUserSummary"("day", "userKey", "kind");

-- CreateIndex
CREATE INDEX "DailyUserSummary_userKey_day_idx" ON "DailyUserSummary"("userKey", "day");

-- CreateTable
CREATE TABLE "DailyUserKeywordSummary" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "day" TEXT NOT NULL,
    "userKey" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "normalizedKeyword" TEXT NOT NULL,
    "displayKeyword" TEXT,
    "total" INTEGER NOT NULL,
    "success" INTEGER NOT NULL,
    "noResult" INTEGER NOT NULL,
    "failed" INTEGER NOT NULL,
    "denied" INTEGER NOT NULL,
    "unknown" INTEGER NOT NULL,
    "lastSearchedAt" TEXT NOT NULL
);

-- CreateIndex
CREATE UNIQUE INDEX "DailyUserKeywordSummary_day_userKey_category_normalizedKeyword_key" ON "DailyUserKeywordSummary"("day", "userKey", "category", "normalizedKeyword");

-- CreateIndex
CREATE INDEX "DailyUserKeywordSummary_userKey_day_idx" ON "DailyUserKeywordSummary"("userKey", "day");

-- CreateIndex
CREATE INDEX "DailyUserKeywordSummary_day_category_idx" ON "DailyUserKeywordSummary"("day", "category");

-- CreateTable
CREATE TABLE "DailyKeywordSummary" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "day" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "normalizedKeyword" TEXT NOT NULL,
    "displayKeyword" TEXT,
    "total" INTEGER NOT NULL,
    "success" INTEGER NOT NULL,
    "noResult" INTEGER NOT NULL,
    "failed" INTEGER NOT NULL,
    "denied" INTEGER NOT NULL,
    "unknown" INTEGER NOT NULL,
    "uniqueUsers" INTEGER NOT NULL
);

-- CreateIndex
CREATE UNIQUE INDEX "DailyKeywordSummary_day_category_normalizedKeyword_key" ON "DailyKeywordSummary"("day", "category", "normalizedKeyword");

-- CreateIndex
CREATE INDEX "DailyKeywordSummary_normalizedKeyword_idx" ON "DailyKeywordSummary"("normalizedKeyword");

-- CreateTable
CREATE TABLE "DailyCategorySummary" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "day" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "total" INTEGER NOT NULL,
    "success" INTEGER NOT NULL,
    "noResult" INTEGER NOT NULL,
    "failed" INTEGER NOT NULL,
    "denied" INTEGER NOT NULL,
    "unknown" INTEGER NOT NULL,
    "uniqueUsers" INTEGER NOT NULL
);

-- CreateIndex
CREATE UNIQUE INDEX "DailyCategorySummary_day_category_key" ON "DailyCategorySummary"("day", "category");

-- CreateTable
CREATE TABLE "MonthlyUserSummary" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "month" TEXT NOT NULL,
    "userKey" TEXT NOT NULL,
    "identity" TEXT NOT NULL,
    "userLabel" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "total" INTEGER NOT NULL,
    "success" INTEGER NOT NULL,
    "noResult" INTEGER NOT NULL,
    "failed" INTEGER NOT NULL,
    "denied" INTEGER NOT NULL,
    "unknown" INTEGER NOT NULL,
    "activeDays" INTEGER NOT NULL,
    "lastSearchedAt" TEXT NOT NULL
);

-- CreateIndex
CREATE UNIQUE INDEX "MonthlyUserSummary_month_userKey_kind_key" ON "MonthlyUserSummary"("month", "userKey", "kind");

-- CreateIndex
CREATE INDEX "MonthlyUserSummary_userKey_idx" ON "MonthlyUserSummary"("userKey");

-- CreateTable
CREATE TABLE "MonthlyKeywordSummary" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "month" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "normalizedKeyword" TEXT NOT NULL,
    "displayKeyword" TEXT,
    "total" INTEGER NOT NULL,
    "success" INTEGER NOT NULL,
    "noResult" INTEGER NOT NULL,
    "failed" INTEGER NOT NULL,
    "denied" INTEGER NOT NULL,
    "unknown" INTEGER NOT NULL,
    "uniqueUsers" INTEGER NOT NULL
);

-- CreateIndex
CREATE UNIQUE INDEX "MonthlyKeywordSummary_month_category_normalizedKeyword_key" ON "MonthlyKeywordSummary"("month", "category", "normalizedKeyword");

-- CreateTable
CREATE TABLE "SearchDay" (
    "day" TEXT NOT NULL PRIMARY KEY,
    "eventCount" INTEGER NOT NULL DEFAULT 0,
    "aggregatedAt" TEXT,
    "verifiedAt" TEXT,
    "monthAggregatedAt" TEXT,
    "rawDeletedAt" TEXT
);

-- CreateTable
CREATE TABLE "SearchLogCheckpoint" (
    "file" TEXT NOT NULL PRIMARY KEY,
    "inode" TEXT NOT NULL,
    "offset" REAL NOT NULL,
    "updatedAt" TEXT NOT NULL
);

-- CreateTable
CREATE TABLE "SearchSyncRun" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "triggeredBy" TEXT NOT NULL,
    "startedAt" TEXT NOT NULL,
    "finishedAt" TEXT,
    "status" TEXT NOT NULL,
    "linesRead" INTEGER NOT NULL DEFAULT 0,
    "eventsAdded" INTEGER NOT NULL DEFAULT 0,
    "daysAggregated" INTEGER NOT NULL DEFAULT 0,
    "rawDeleted" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT
);

-- CreateIndex
CREATE INDEX "SearchSyncRun_startedAt_idx" ON "SearchSyncRun"("startedAt");
