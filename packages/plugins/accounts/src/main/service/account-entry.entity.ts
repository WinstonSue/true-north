import { Column, Entity, Index } from 'typeorm';
import { BaseEntity } from '@true-north/plugin-sdk/main';

@Entity('account_entry')
@Index(['updatedAt'])
export class AccountEntry extends BaseEntity {
  @Index()
  @Column('varchar', { length: 80 })
  platform!: string;

  @Column('varchar', { length: 255 })
  account!: string;

  @Column('varchar', { length: 2048, nullable: true })
  loginUrl?: string | null;

  @Column('simple-json', { nullable: true })
  tags?: string[] | null;

  @Column('text', { nullable: true, select: false })
  passwordHint?: string | null;
}
