import { Body, Controller, Delete, Get, Param, Post, Put, Query } from '@true-north/plugin-sdk/main';
import type { AccountEntryDetailVo, AccountEntryFilterOptionsVo, AccountEntryFilterVo, AccountEntryListVo } from '@true-north/vo';
import { accountService } from './account.service';

@Controller('/entries')
export class AccountsController {
  @Get('/options', { description: '账号筛选项' })
  options(): Promise<AccountEntryFilterOptionsVo> {
    return accountService.options();
  }

  @Get('/', { description: '账号摘要列表' })
  list(@Query() query?: AccountEntryFilterVo): Promise<AccountEntryListVo> {
    return accountService.list(query);
  }

  @Get('/:id', { description: '账号详情' })
  detail(@Param('id') id: string): Promise<AccountEntryDetailVo> {
    return accountService.detail(id);
  }

  @Post('/', { description: '新建账号' })
  create(@Body() body: unknown): Promise<AccountEntryDetailVo> {
    return accountService.create(body);
  }

  @Put('/:id', { description: '更新账号' })
  update(@Param('id') id: string, @Body() body: unknown): Promise<AccountEntryDetailVo> {
    return accountService.update(id, body);
  }

  @Delete('/:id', { description: '删除账号' })
  remove(@Param('id') id: string): Promise<boolean> {
    return accountService.delete(id);
  }
}
