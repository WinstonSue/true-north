import TodoController from '../todo';
import type { Todo as TodoVO } from '@true-north/vo';
import { TodoRelatedType } from '@true-north/enum';
import { MethodOptions } from '../type';
import { withToast } from '../with-toast';

export default class TodoService {
  static async create(body: TodoVO.CreateTodoVo, options?: MethodOptions) {
    return withToast(() => TodoController.create(body), '创建成功', options);
  }

  static async delete(relatedType: TodoRelatedType, id: string, options?: MethodOptions) {
    return withToast(() => TodoController.delete(relatedType, id), '删除成功', options);
  }

  static async update(relatedType: TodoRelatedType, id: string, body: TodoVO.UpdateTodoVo, options?: MethodOptions) {
    return withToast(() => TodoController.update(relatedType, id, body), '操作成功', options);
  }

  static async page(query?: TodoVO.TodoPageFilterVo) {
    return withToast(() => TodoController.page(query));
  }

  static async find(relatedType: TodoRelatedType, id: string, options?: MethodOptions) {
    return withToast(() => TodoController.find(relatedType, id), undefined, options);
  }

  static async done(relatedType: TodoRelatedType, id: string, body?: { doneAt?: string }, options?: MethodOptions) {
    return withToast(() => TodoController.done(relatedType, id, body), '操作成功', options);
  }

  static async abandon(relatedType: TodoRelatedType, id: string, options?: MethodOptions) {
    return withToast(() => TodoController.abandon(relatedType, id), '操作成功', options);
  }

  static async restore(relatedType: TodoRelatedType, id: string, options?: MethodOptions) {
    return withToast(() => TodoController.restore(relatedType, id), '操作成功', options);
  }

  static async list(query?: TodoVO.TodoFilterVo) {
    return withToast(() => TodoController.list(query));
  }

  static async doneBatch(body: TodoVO.TodoFilterVo, options?: MethodOptions) {
    return withToast(() => TodoController.doneBatch(body), '批量完成成功', options);
  }
}
