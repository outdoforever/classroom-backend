import express from 'express';
import { and, or, ilike, eq, sql, getTableColumns, desc, asc } from 'drizzle-orm';
import { db } from '../db/index.js';
import { departments, subjects } from '../db/schema/index.js';
import { requireRole } from '../middleware/auth.js';

const router = express.Router();

router.get("/", async (req, res) => {
    try {
        const { search, sortField, sortOrder, page = 1, limit = 10 } = req.query;

        const currentPage = Math.max(1, Number(page) || 1);
        const limitPerPage = Math.max(1, Number(limit) || 10);
        const offset = (currentPage - 1) * limitPerPage;

        const filterConditions = [];
        if (search) {
            filterConditions.push(
                or(
                    ilike(departments.name, `%${search}%`),
                    ilike(departments.code, `%${search}%`)
                )
            );
        }

        const whereClause = filterConditions.length > 0 ? and(...filterConditions) : undefined;

        const countResult = await db
            .select({ count: sql<number>`cast(count(*) as int)` })
            .from(departments)
            .where(whereClause);

        const totalCount = countResult[0]?.count ?? 0;

        const orderByClause =
            sortField === 'name'
                ? sortOrder === 'asc' ? asc(departments.name) : desc(departments.name)
                : sortField === 'code'
                    ? sortOrder === 'asc' ? asc(departments.code) : desc(departments.code)
                    : sortOrder === 'asc' ? asc(departments.createdAt) : desc(departments.createdAt);

        const departmentsList = await db
            .select({
                ...getTableColumns(departments),
                subjectCount: sql<number>`cast(count(${subjects.id}) as int)`,
            })
            .from(departments)
            .leftJoin(subjects, eq(subjects.departmentId, departments.id))
            .where(whereClause)
            .groupBy(departments.id)
            .orderBy(orderByClause)
            .limit(limitPerPage)
            .offset(offset);

        res.status(200).json({
            data: departmentsList,
            pagination: {
                page: currentPage,
                limit: limitPerPage,
                total: totalCount,
                totalPages: Math.ceil(totalCount / limitPerPage),
            }
        });
    } catch (e) {
        console.error(`GET /departments error ${e}`);
        res.status(500).json({ error: 'Failed to get departments' });
    }
});

router.get("/:id", async (req, res) => {
    try {
        const id = Number(req.params.id);
        if (!Number.isFinite(id)) return res.status(400).json({ error: 'Invalid department ID' });

        const [department] = await db.select().from(departments).where(eq(departments.id, id));
        if (!department) return res.status(404).json({ error: 'Department not found' });

        const deptSubjects = await db.select().from(subjects).where(eq(subjects.departmentId, id));
        res.status(200).json({ data: { ...department, subjects: deptSubjects } });
    } catch (e) {
        console.error(`GET /departments/:id error ${e}`);
        res.status(500).json({ error: 'Failed to get department' });
    }
});

router.post("/", requireRole('admin'), async (req, res) => {
    try {
        const { code, name, description } = req.body;
        if (!code || !name) {
            return res.status(400).json({ error: 'Code and name are required' });
        }

        const [created] = await db
            .insert(departments)
            .values({ code: String(code).toUpperCase(), name, description })
            .returning();

        res.status(201).json({ data: created });
    } catch (e) {
        console.error(`POST /departments error ${e}`);
        res.status(500).json({ error: 'Failed to create department' });
    }
});

const updateDepartment = async (req: express.Request, res: express.Response) => {
    try {
        const id = Number(req.params.id);
        if (!Number.isFinite(id)) return res.status(400).json({ error: 'Invalid department ID' });

        const { code, name, description } = req.body;
        const [updated] = await db
            .update(departments)
            .set({
                ...(code !== undefined ? { code: String(code).toUpperCase() } : {}),
                ...(name !== undefined ? { name } : {}),
                ...(description !== undefined ? { description } : {}),
            })
            .where(eq(departments.id, id))
            .returning();

        if (!updated) return res.status(404).json({ error: 'Department not found' });
        res.status(200).json({ data: updated });
    } catch (e) {
        console.error(`UPDATE /departments/:id error ${e}`);
        res.status(500).json({ error: 'Failed to update department' });
    }
};

router.put("/:id", requireRole('admin'), updateDepartment);
router.patch("/:id", requireRole('admin'), updateDepartment);

router.delete("/:id", requireRole('admin'), async (req, res) => {
    try {
        const id = Number(req.params.id);
        if (!Number.isFinite(id)) return res.status(400).json({ error: 'Invalid department ID' });

        const linkedSubjects = await db
            .select({ count: sql<number>`cast(count(*) as int)` })
            .from(subjects)
            .where(eq(subjects.departmentId, id));

        if ((linkedSubjects[0]?.count ?? 0) > 0) {
            return res.status(409).json({
                error: 'Cannot delete department while subjects are assigned to it. Delete or reassign those subjects first.',
            });
        }

        const [deleted] = await db.delete(departments).where(eq(departments.id, id)).returning();
        if (!deleted) return res.status(404).json({ error: 'Department not found' });

        res.status(200).json({ data: deleted });
    } catch (e) {
        console.error(`DELETE /departments/:id error ${e}`);
        res.status(500).json({ error: 'Failed to delete department' });
    }
});

export default router;
