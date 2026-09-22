import HabitController from '../habit';
import type { Habit as HabitVO } from '@true-north/vo';
import { MethodOptions } from '../type';
import { withToast } from '../with-toast';

export default class HabitService {
  static async create(createHabitVo: HabitVO.CreateHabitVo, options?: MethodOptions) {
    return withToast(() => HabitController.create(createHabitVo), '创建成功', options);
  }

  static async delete(id: string, options?: MethodOptions) {
    return withToast(() => HabitController.delete(id), '删除成功', options);
  }

  static async update(id: string, updateHabitVo: HabitVO.UpdateHabitVo, options?: MethodOptions) {
    return withToast(() => HabitController.update(id, updateHabitVo), '操作成功', options);
  }

  static async find(id: string) {
    return withToast(() => HabitController.find(id));
  }

  static async findByFilter(habitListFiltersVo?: HabitVO.HabitFilterVo) {
    return withToast(() => HabitController.findByFilter(habitListFiltersVo));
  }

  static async page(habitPageFilterVo?: HabitVO.HabitPageFilterVo) {
    return withToast(() => HabitController.page(habitPageFilterVo));
  }

  static async abandon(id: string, options?: MethodOptions) {
    return withToast(() => HabitController.abandon(id), '操作成功', options);
  }

  static async restore(id: string, options?: MethodOptions) {
    return withToast(() => HabitController.restore(id), '操作成功', options);
  }

  static async pause(id: string, options?: MethodOptions) {
    return withToast(() => HabitController.pause(id), '习惯已暂停', options);
  }

  static async activate(id: string, options?: MethodOptions) {
    return withToast(() => HabitController.activate(id), '习惯已开始', options);
  }
}
