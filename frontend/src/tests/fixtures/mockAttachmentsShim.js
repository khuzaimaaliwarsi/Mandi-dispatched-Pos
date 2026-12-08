const attachments = new Map();

export async function saveAttachment(record) {
  const id = record.id || `att_${attachments.size + 1}`;
  const stored = { ...record, id };
  attachments.set(id, stored);
  return stored;
}

export async function getAttachment(id) {
  return attachments.get(id) || null;
}

export async function deleteAttachment(id) {
  attachments.delete(id);
}

export async function clearAttachments() {
  attachments.clear();
}
