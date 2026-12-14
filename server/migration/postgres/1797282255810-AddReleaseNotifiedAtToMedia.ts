import type { MigrationInterface, QueryRunner } from 'typeorm';

export class AddReleaseNotifiedAtToMedia1797282255810 implements MigrationInterface {
  name = 'AddReleaseNotifiedAtToMedia1797282255810';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "media" ADD "releaseNotifiedAt" TIMESTAMP WITH TIME ZONE`
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "media" DROP COLUMN "releaseNotifiedAt"`
    );
  }
}
