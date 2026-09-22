import GoalController from '../goal';
import type { Goal as GoalVO } from '@true-north/vo';
import { MethodOptions } from '../type';
import { withToast } from '../with-toast';

export default class GoalService {
  static async create(body: GoalVO.CreateGoalVo, options?: MethodOptions) {
    return withToast(() => GoalController.create(body), '创建成功', options);
  }

  static async delete(id: string, options?: MethodOptions) {
    return withToast(() => GoalController.delete(id), '删除成功', options);
  }

  static async update(id: string, updateGoalVo: GoalVO.UpdateGoalVo, options?: MethodOptions) {
    return withToast(() => GoalController.update(id, updateGoalVo), '操作成功', options);
  }

  static async find(id: string) {
    return withToast(() => GoalController.find(id));
  }

  static async findByFilter(goalListFiltersVo?: GoalVO.GoalFilterVo) {
    return withToast(() => GoalController.findByFilter(goalListFiltersVo));
  }

  static async page(goalPageFilterVo?: GoalVO.GoalPageFilterVo) {
    return withToast(() => GoalController.page(goalPageFilterVo));
  }

  static async getTree(goalListFiltersVo?: GoalVO.GoalFilterVo) {
    return withToast(() => GoalController.getTree(goalListFiltersVo));
  }

  static async findRoots() {
    return withToast(() => GoalController.findRoots());
  }

  static async findChildren(parentId: string) {
    return withToast(() => GoalController.findChildren(parentId));
  }

  static async abandon(id: string, options?: MethodOptions) {
    return withToast(() => GoalController.abandon(id), '操作成功', options);
  }

  static async restore(id: string, options?: MethodOptions) {
    return withToast(() => GoalController.restore(id), '操作成功', options);
  }

  static async markDone(id: string, options?: MethodOptions) {
    return withToast(() => GoalController.markDone(id), '操作成功', options);
  }
}
