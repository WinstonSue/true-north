import TaskController from '../task';
import type { Task as TaskVO } from '@true-north/vo';
import { MethodOptions } from '../type';
import { withToast } from '../with-toast';

export default class TaskService {
  static async create(createTaskVo: TaskVO.CreateTaskVo, options?: MethodOptions) {
    return withToast(() => TaskController.create(createTaskVo), '创建成功', options);
  }

  static async delete(id: string, options?: MethodOptions) {
    return withToast(() => TaskController.delete(id), '删除成功', options);
  }

  static async update(id: string, body: TaskVO.UpdateTaskVo, options?: MethodOptions) {
    return withToast(() => TaskController.update(id, body), '操作成功', options);
  }

  static async find(id: string) {
    return withToast(() => TaskController.find(id));
  }

  static async findByFilter(taskListFiltersVo?: TaskVO.TaskFilterVo) {
    return withToast(() => TaskController.findByFilter(taskListFiltersVo));
  }

  static async getTree(taskFilterVo?: TaskVO.TaskFilterVo) {
    return withToast(() => TaskController.getTree(taskFilterVo));
  }

  static async page(taskPageFilterVo?: TaskVO.TaskPageFilterVo) {
    return withToast(() => TaskController.page(taskPageFilterVo));
  }

  static async taskWithRelations(id: string) {
    return withToast(() => TaskController.taskWithRelations(id));
  }

  static async abandon(id: string, options?: MethodOptions) {
    return withToast(() => TaskController.abandon(id), '操作成功', options);
  }

  static async restore(id: string, options?: MethodOptions) {
    return withToast(() => TaskController.restore(id), '操作成功', options);
  }

  static async markDone(id: string, options?: MethodOptions) {
    return withToast(() => TaskController.markDone(id), '操作成功', options);
  }

  static async start(id: string, options?: MethodOptions) {
    return withToast(() => TaskController.start(id), '任务已开始', options);
  }

  static async pause(id: string, options?: MethodOptions) {
    return withToast(() => TaskController.pause(id), '任务已暂停', options);
  }
}
