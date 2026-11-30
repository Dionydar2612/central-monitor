import { useEffect, useState } from 'react';
import { getMs365Settings, updateMs365Settings, type Ms365Settings } from '../api/ms365Settings';

export default function Ms365SettingsView() {
  const [settings, setSettings] = useState<Ms365Settings | null>(null);
  const [tenantId, setTenantId] = useState('');
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const [redirectUri, setRedirectUri] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    load();
  }, []);

  async function load() {
    setLoading(true);
    setError('');
    try {
      const data = await getMs365Settings();
      setSettings(data);
      setTenantId(data.tenantId ?? '');
      setClientId(data.clientId ?? '');
      setRedirectUri(data.redirectUri ?? '');
      setClientSecret('');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }

  async function handleSave() {
    setSaving(true);
    setError('');
    try {
      const updated = await updateMs365Settings({
        tenantId: tenantId.trim() || undefined,
        clientId: clientId.trim() || undefined,
        clientSecret: clientSecret.trim() ? clientSecret.trim() : undefined,
        redirectUri: redirectUri.trim() || undefined,
      });
      setSettings(updated);
      setClientSecret('');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div style={{ maxWidth: 640, margin: '32px auto', padding: '0 16px', textAlign: 'left' }}>
      <h2>MS365 / Entra ID Settings</h2>

      <div
        style={{
          background: '#fef9c3',
          color: '#854d0e',
          padding: 12,
          borderRadius: 6,
          marginBottom: 16,
          fontSize: 13,
        }}
      >
        ฟีเจอร์ login ผ่าน MS365 ยังไม่เปิดใช้งานในเวอร์ชันนี้ (รอการอนุมัติเชื่อมต่อ MS365) — หน้านี้ให้ admin
        เตรียมค่าที่จำเป็นไว้ล่วงหน้าได้เท่านั้น ระบบจะยังคง login ด้วย Local account เป็นหลัก
      </div>

      {error && <div style={{ color: 'crimson', marginBottom: 12 }}>{error}</div>}

      {loading ? (
        <div>กำลังโหลด...</div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, maxWidth: 420 }}>
          <label>
            Tenant ID
            <input
              style={{ width: '100%' }}
              value={tenantId}
              onChange={(e) => setTenantId(e.target.value)}
            />
          </label>
          <label>
            Client ID
            <input
              style={{ width: '100%' }}
              value={clientId}
              onChange={(e) => setClientId(e.target.value)}
            />
          </label>
          <label>
            Client Secret {settings?.clientSecretSet && !clientSecret ? '(มีค่าเก็บไว้แล้ว — เว้นว่างถ้าไม่เปลี่ยน)' : ''}
            <input
              type="password"
              style={{ width: '100%' }}
              value={clientSecret}
              onChange={(e) => setClientSecret(e.target.value)}
              placeholder={settings?.clientSecretSet ? '••••••••' : ''}
            />
          </label>
          <label>
            Redirect URI
            <input
              style={{ width: '100%' }}
              value={redirectUri}
              onChange={(e) => setRedirectUri(e.target.value)}
            />
          </label>
          <div>
            <button onClick={handleSave} disabled={saving}>
              {saving ? 'กำลังบันทึก...' : 'บันทึก'}
            </button>
          </div>
          {settings && (
            <div style={{ fontSize: 12, color: '#666' }}>
              อัปเดตล่าสุด: {new Date(settings.updatedAt).toLocaleString()}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
