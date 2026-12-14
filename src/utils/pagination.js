/** Runs a paginated find + count. Returns { data, page, limit, total }. */
export async function paginate(Model, filter, { page = 1, limit = 50, sort, select, map = (d) => d }) {
  const [rows, total] = await Promise.all([
    Model.find(filter)
      .sort(sort)
      .skip((page - 1) * limit)
      .limit(limit)
      .select(select)
      .lean(),
    Model.countDocuments(filter),
  ]);
  return { data: rows.map(map), page, limit, total };
}

/** A case-insensitive "contains" regex from user text, with regex characters escaped. */
export function containsRegex(text) {
  return new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
}
