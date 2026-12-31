CREATE TABLE "AdminLoginActivity" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "userId" TEXT NOT NULL,
  "outcome" TEXT NOT NULL,
  "method" TEXT NOT NULL,
  "ipAddress" TEXT,
  "userAgent" TEXT,
  "trusted" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "AdminLoginActivity_userId_createdAt_idx" ON "AdminLoginActivity"("userId", "createdAt");
CREATE TABLE "AdminTrustedDevice" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "userId" TEXT NOT NULL,
  "tokenHash" TEXT NOT NULL,
  "label" TEXT NOT NULL,
  "userAgent" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lastSeenAt" TIMESTAMP(3)
);
CREATE UNIQUE INDEX "AdminTrustedDevice_tokenHash_key" ON "AdminTrustedDevice"("tokenHash");
CREATE INDEX "AdminTrustedDevice_userId_idx" ON "AdminTrustedDevice"("userId");
