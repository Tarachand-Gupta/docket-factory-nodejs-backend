-- AlterTable
ALTER TABLE "project_questions" ADD COLUMN     "generated_at" TIMESTAMP(6),
ADD COLUMN     "selected_thumbnails" JSONB,
ADD COLUMN     "status" VARCHAR(20) NOT NULL DEFAULT 'pending_answer',
ADD COLUMN     "thumbnails" JSONB;

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "billing_info" VARCHAR(500),
ADD COLUMN     "gstin" VARCHAR(20);

-- CreateTable
CREATE TABLE "project_documents" (
    "id" SERIAL NOT NULL,
    "project_id" INTEGER NOT NULL,
    "user_id" INTEGER NOT NULL,
    "file_name" VARCHAR(255),
    "pdf_url" VARCHAR(500) NOT NULL,
    "extracted_text" TEXT,
    "python_job_id" VARCHAR(255),
    "status" VARCHAR(20) NOT NULL DEFAULT 'pending',
    "created_at" TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "project_documents_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "idx_project_documents_proj" ON "project_documents"("project_id");

-- AddForeignKey
ALTER TABLE "project_documents" ADD CONSTRAINT "project_documents_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_documents" ADD CONSTRAINT "project_documents_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
