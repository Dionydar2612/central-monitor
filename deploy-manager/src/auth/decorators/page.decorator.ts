import { SetMetadata } from '@nestjs/common';

// หน้า Deploy Manager ที่ endpoint นี้เป็นของ (มีสิทธิ์หน้าใดหน้าหนึ่ง = เข้าได้ · ADMIN เข้าได้ทุกหน้า)
// สิทธิ์รายหน้าตั้งที่ Central Monitor > User Management (access.deploy)
export const PAGES_KEY = 'pages';
export const Page = (...pages: string[]) => SetMetadata(PAGES_KEY, pages);
