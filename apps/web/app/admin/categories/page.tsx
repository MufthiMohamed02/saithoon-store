import { categorySchema } from '@saithoon/contracts';
import { serverApi } from '../../../lib/api';
import { requireAdminPage } from '../../../lib/admin';
import { CategoryEditor } from '../../../components/category-editor';
export default async function CategoriesAdmin() {
  await requireAdminPage();
  return (
    <CategoryEditor
      initial={await serverApi(
        '/api/v1/admin/categories',
        categorySchema.array(),
        true,
      )}
    />
  );
}
