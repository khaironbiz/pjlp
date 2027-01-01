<script>
  import { untrack } from 'svelte';
  import Modal from '../components/ui/Modal.svelte';
  import { recordAuditLog } from '../services/adminService.js';
  import {
    changeCurrentPassword,
    normalizeUserRoles,
    refreshCurrentUserProfile
  } from '../services/authService.js';
  import {
    EDUCATION_LEVELS,
    GENDER_OPTIONS,
    MARITAL_STATUS_OPTIONS,
    fetchExistingProfilePhotoDoc,
    getInitials,
    getProfileCompleteness,
    removeProfilePhoto,
    splitDisplayName,
    updateOwnProfile,
    uploadProfilePhoto,
    validateUsername
  } from '../services/profileService.js';
  import { confirmDialog } from '../utils/dialog.js';
  import { getTodayISO } from '../utils/format.js';

  let { state: appState, callbacks } = $props();

  const initialUser = untrack(() => appState.currentUser || {});
  const initialNames = untrack(() =>
    !initialUser.firstName && initialUser.displayName
      ? splitDisplayName(initialUser.displayName)
      : { firstName: initialUser.firstName || '', lastName: initialUser.lastName || '' }
  );

  let firstName = $state(initialNames.firstName);
  let lastName = $state(initialNames.lastName);
  let username = $state(initialUser.username || '');
  let whatsapp = $state(initialUser.whatsapp || '');
  let gender = $state(initialUser.gender || '');
  let birthDate = $state(initialUser.birthDate || '');
  let educationLevel = $state(initialUser.educationLevel || '');
  let maritalStatus = $state(initialUser.maritalStatus || '');
  let photoUrl = $state(initialUser.photoUrl || '');

  let fotoDocRecord = $state(null);
  let savingProfile = $state(false);
  let uploadingPhoto = $state(false);
  let removingPhoto = $state(false);
  let refreshing = $state(false);
  let showPhotoModal = $state(false);

  let fileInputEl = $state(null);

  // Ubah Password
  let newPassword = $state('');
  let confirmPassword = $state('');
  let showNewPass = $state(false);
  let showConfirmPass = $state(false);
  let changingPassword = $state(false);
  let passwordError = $state('');

  const todayISO = getTodayISO();

  let user = $derived(appState.currentUser || {});
  let roles = $derived(normalizeUserRoles(user));
  let unitNames = $derived.by(() => {
    const ids = Array.isArray(user.units) ? user.units : [];
    const units = Array.isArray(appState.units) ? appState.units : [];
    return ids.map((id) => {
      const found = units.find((u) => u.unitId === id);
      return found?.unitName || found?.name || id;
    });
  });

  let roleLabels = $derived.by(() => {
    const allRoles = Array.isArray(appState.roles) ? appState.roles : [];
    return roles.map((r) => {
      const found = allRoles.find((x) => x.roleId === r);
      return found?.name || found?.label || r.toUpperCase();
    });
  });

  let usernameStatus = $derived.by(() => {
    if (!String(username || '').trim()) {
      return { valid: false, message: 'Username wajib diisi.' };
    }
    return validateUsername(username);
  });

  let previewCompleteness = $derived(
    getProfileCompleteness({
      firstName,
      lastName,
      username,
      whatsapp,
      gender,
      birthDate,
      educationLevel,
      maritalStatus,
      photoUrl
    })
  );

  let displayFullName = $derived(
    [String(firstName || '').trim(), String(lastName || '').trim()].filter(Boolean).join(' ') ||
      user.displayName ||
      user.username ||
      'Pengguna'
  );

  let initials = $derived(getInitials(displayFullName));

  function syncFormFromUser(u) {
    if (!u) return;
    const fallback = !u.firstName && u.displayName ? splitDisplayName(u.displayName) : null;
    firstName = u.firstName || fallback?.firstName || '';
    lastName = u.lastName || fallback?.lastName || '';
    username = u.username || '';
    whatsapp = u.whatsapp || '';
    gender = u.gender || '';
    birthDate = u.birthDate || '';
    educationLevel = u.educationLevel || '';
    maritalStatus = u.maritalStatus || '';
    if (u.photoUrl) {
      photoUrl = u.photoUrl;
    }
  }

  $effect(() => {
    const uid = user?.uid;
    if (!uid) return;
    let cancelled = false;
    fetchExistingProfilePhotoDoc(uid).then((docData) => {
      if (cancelled || !docData) return;
      fotoDocRecord = docData.foto || null;
      if (!photoUrl && docData.foto?.url) {
        photoUrl = docData.foto.url;
        callbacks?.onProfileUpdated?.({ photoUrl: docData.foto.url });
      }
    });
    return () => {
      cancelled = true;
    };
  });

  async function handleRefreshProfile() {
    if (!user?.uid) return;
    refreshing = true;
    try {
      const fresh = await refreshCurrentUserProfile(user);
      if (fresh) {
        syncFormFromUser(fresh);
        callbacks?.onProfileUpdated?.(fresh);
        callbacks?.onToast?.('Data profil berhasil dimuat ulang.', 'success');
      }
    } catch (err) {
      callbacks?.onToast?.(err?.message || 'Gagal memuat ulang profil.', 'error');
    } finally {
      refreshing = false;
    }
  }

  async function handleSaveProfile(e) {
    e.preventDefault();
    if (!user?.uid) return;
    savingProfile = true;
    try {
      const updated = await updateOwnProfile(
        user.uid,
        {
          firstName,
          lastName,
          username,
          whatsapp,
          gender,
          birthDate,
          educationLevel,
          maritalStatus
        },
        user
      );

      username = updated.username;
      whatsapp = updated.whatsapp;
      firstName = updated.firstName;
      lastName = updated.lastName;

      callbacks?.onProfileUpdated?.({
        firstName: updated.firstName,
        lastName: updated.lastName,
        displayName: updated.displayName,
        username: updated.username,
        whatsapp: updated.whatsapp,
        gender: updated.gender,
        birthDate: updated.birthDate,
        educationLevel: updated.educationLevel,
        maritalStatus: updated.maritalStatus,
        updatedAt: updated.updatedAt
      });

      recordAuditLog(
        {
          action: 'profile_updated',
          targetType: 'user',
          targetId: user.uid,
          detail: `Memperbarui profil sendiri (${updated.displayName} / @${updated.username})`
        },
        { ...user, displayName: updated.displayName, username: updated.username }
      ).catch(() => {});

      callbacks?.onToast?.('Profil berhasil disimpan.', 'success');
    } catch (err) {
      callbacks?.onToast?.(err?.message || 'Gagal menyimpan perubahan profil.', 'error');
    } finally {
      savingProfile = false;
    }
  }

  function triggerPhotoPicker() {
    fileInputEl?.click();
  }

  async function handlePhotoSelected(e) {
    const file = e.currentTarget?.files?.[0];
    if (e.currentTarget) e.currentTarget.value = '';
    if (!file || !user?.uid) return;

    uploadingPhoto = true;
    try {
      const res = await uploadProfilePhoto(user.uid, file, fotoDocRecord);
      photoUrl = res.photoUrl;
      fotoDocRecord = res.fotoRecord;
      callbacks?.onProfileUpdated?.({ photoUrl: res.photoUrl });

      recordAuditLog(
        {
          action: 'profile_photo_updated',
          targetType: 'user',
          targetId: user.uid,
          detail: 'Memperbarui pass foto profil'
        },
        user
      ).catch(() => {});

      callbacks?.onToast?.('Pass foto berhasil diperbarui & disinkronkan ke berkas.', 'success');
    } catch (err) {
      callbacks?.onToast?.(err?.message || 'Gagal mengunggah pass foto.', 'error');
    } finally {
      uploadingPhoto = false;
    }
  }

  async function handleRemovePhoto() {
    if (!user?.uid || !photoUrl) return;
    const ok = await confirmDialog({
      title: 'Hapus Pass Foto?',
      text: 'Pass foto akan dihapus dari profil dan berkas pemberkasan Anda.',
      confirmText: 'Ya, Hapus',
      cancelText: 'Batal',
      danger: true
    });
    if (!ok) return;

    removingPhoto = true;
    try {
      await removeProfilePhoto(user.uid, fotoDocRecord);
      photoUrl = '';
      fotoDocRecord = null;
      callbacks?.onProfileUpdated?.({ photoUrl: '' });

      recordAuditLog(
        {
          action: 'profile_photo_removed',
          targetType: 'user',
          targetId: user.uid,
          detail: 'Menghapus pass foto profil'
        },
        user
      ).catch(() => {});

      callbacks?.onToast?.('Pass foto berhasil dihapus.', 'success');
    } catch (err) {
      callbacks?.onToast?.(err?.message || 'Gagal menghapus pass foto.', 'error');
    } finally {
      removingPhoto = false;
    }
  }

  async function handleChangePassword(e) {
    e.preventDefault();
    passwordError = '';

    if (!newPassword || newPassword.length < 8) {
      passwordError = 'Password baru minimal 8 karakter.';
      return;
    }
    if (newPassword !== confirmPassword) {
      passwordError = 'Konfirmasi password tidak sama.';
      return;
    }

    changingPassword = true;
    try {
      await changeCurrentPassword(newPassword, user);
      newPassword = '';
      confirmPassword = '';

      recordAuditLog(
        {
          action: 'profile_password_changed',
          targetType: 'user',
          targetId: user.uid,
          detail: 'Mengganti password akun secara mandiri'
        },
        user
      ).catch(() => {});

      callbacks?.onToast?.('Password berhasil diubah.', 'success');
    } catch (err) {
      passwordError = err?.message || 'Gagal mengubah password.';
    } finally {
      changingPassword = false;
    }
  }
</script>

<div class="space-y-4 sm:space-y-6 max-w-4xl mx-auto">
  <!-- Header Card + Pass Foto + Progress -->
  <section class="bg-white rounded-2xl border border-slate-200 shadow-sm p-4 sm:p-6">
    <div class="flex flex-col sm:flex-row sm:items-center gap-4 sm:gap-5">
      <div class="flex items-center gap-4 sm:flex-col sm:items-center shrink-0">
        <button
          type="button"
          onclick={() => {
            if (photoUrl) showPhotoModal = true;
          }}
          aria-label="Lihat Pass Foto"
          class="relative w-20 h-24 sm:w-24 sm:h-28 rounded-xl overflow-hidden border-2 border-teal-100 bg-slate-100 shadow-sm shrink-0 touch-manipulation {photoUrl
            ? 'cursor-zoom-in hover:border-teal-400 transition-colors'
            : 'cursor-default'}"
        >
          {#if photoUrl}
            <img
              src={photoUrl}
              alt="Pass Foto {displayFullName}"
              class="w-full h-full object-cover object-top"
            />
          {:else}
            <div class="w-full h-full flex flex-col items-center justify-center bg-teal-50 text-teal-700">
              <span class="text-xl font-bold">{initials}</span>
              <span class="text-[10px] text-teal-600 mt-0.5">Belum Ada</span>
            </div>
          {/if}
        </button>

        <div class="flex flex-col gap-2 sm:hidden min-w-0 flex-1">
          <h1 class="text-lg font-bold text-slate-900 leading-tight truncate">{displayFullName}</h1>
          <p class="text-xs text-slate-500 truncate">@{username || user.username || '-'}</p>
          <div class="flex flex-wrap gap-1">
            {#each roleLabels as lbl (lbl)}
              <span class="inline-flex text-[10px] font-semibold uppercase px-2 py-0.5 rounded-full bg-teal-50 text-teal-700 border border-teal-200">
                {lbl}
              </span>
            {/each}
          </div>
        </div>
      </div>

      <div class="flex-1 min-w-0 space-y-3">
        <div class="hidden sm:block">
          <div class="flex items-start justify-between gap-3">
            <div class="min-w-0">
              <h1 class="text-xl font-bold text-slate-900 truncate">{displayFullName}</h1>
              <p class="text-sm text-slate-500 truncate">@{username || user.username || '-'} • {user.email || '-'}</p>
            </div>
            <button
              type="button"
              onclick={handleRefreshProfile}
              disabled={refreshing}
              class="rounded-lg border border-slate-200 hover:bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors shrink-0 touch-manipulation disabled:opacity-50"
            >
              {refreshing ? 'Memuat...' : 'Muat Ulang'}
            </button>
          </div>
          <div class="flex flex-wrap gap-1.5 mt-2">
            {#each roleLabels as lbl (lbl)}
              <span class="inline-flex text-[11px] font-semibold uppercase px-2.5 py-0.5 rounded-full bg-teal-50 text-teal-700 border border-teal-200">
                {lbl}
              </span>
            {/each}
          </div>
        </div>

        <!-- Tombol Aksi Pass Foto -->
        <div class="flex flex-col sm:flex-row gap-2">
          <input
            bind:this={fileInputEl}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            onchange={handlePhotoSelected}
            class="hidden"
          />
          <button
            type="button"
            onclick={triggerPhotoPicker}
            disabled={uploadingPhoto || removingPhoto}
            class="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white px-4 py-2.5 sm:py-2 text-xs sm:text-sm font-semibold transition-colors touch-manipulation disabled:opacity-60"
          >
            {uploadingPhoto ? 'Mengunggah Foto...' : photoUrl ? 'Ganti Pass Foto' : 'Unggah Pass Foto'}
          </button>
          {#if photoUrl}
            <button
              type="button"
              onclick={handleRemovePhoto}
              disabled={uploadingPhoto || removingPhoto}
              class="w-full sm:w-auto inline-flex items-center justify-center rounded-lg border border-rose-200 text-rose-700 hover:bg-rose-50 px-4 py-2.5 sm:py-2 text-xs sm:text-sm font-medium transition-colors touch-manipulation disabled:opacity-60"
            >
              {removingPhoto ? 'Menghapus...' : 'Hapus Foto'}
            </button>
          {/if}
          <button
            type="button"
            onclick={handleRefreshProfile}
            disabled={refreshing}
            class="sm:hidden w-full inline-flex items-center justify-center rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 px-4 py-2.5 text-xs font-medium transition-colors touch-manipulation disabled:opacity-50"
          >
            {refreshing ? 'Memuat...' : 'Muat Ulang Data'}
          </button>
        </div>

        <p class="text-[11px] text-slate-500">
          Gunakan pass foto resmi menghadap depan (JPG/PNG/WEBP). Foto akan dikompresi otomatis dan disinkronkan ke berkas pemberkasan Anda.
        </p>

        <!-- Bar Kelengkapan Profil -->
        <div class="pt-1">
          <div class="flex items-center justify-between text-xs mb-1.5">
            <span class="font-medium text-slate-700">Kelengkapan Profil</span>
            <span class="font-semibold {previewCompleteness.isComplete ? 'text-emerald-700' : 'text-amber-700'}">
              {previewCompleteness.completedCount}/{previewCompleteness.totalCount} Lengkap ({previewCompleteness.percent}%)
            </span>
          </div>
          <div class="w-full h-2 rounded-full bg-slate-100 overflow-hidden">
            <div
              class="h-full rounded-full transition-all duration-300 {previewCompleteness.isComplete
                ? 'bg-emerald-500'
                : 'bg-amber-500'}"
              style="width: {previewCompleteness.percent}%"
            ></div>
          </div>
          {#if !previewCompleteness.isComplete}
            <p class="text-[11px] text-amber-700 mt-1.5">
              Belum diisi: {previewCompleteness.items
                .filter((i) => !i.done)
                .map((i) => i.label)
                .join(', ')}.
            </p>
          {/if}
        </div>
      </div>
    </div>
  </section>

  <!-- Form Data Diri -->
  <section class="bg-white rounded-2xl border border-slate-200 shadow-sm p-4 sm:p-6">
    <div class="mb-4">
      <h2 class="text-base sm:text-lg font-bold text-slate-900">Data Diri</h2>
      <p class="text-xs text-slate-500 mt-0.5">
        Pastikan informasi pribadi Anda selalu akurat dan terbaru.
      </p>
    </div>

    <form onsubmit={handleSaveProfile} class="space-y-4">
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label for="prof-first-name" class="label-field">
            Nama Depan <span class="text-rose-600">*</span>
          </label>
          <input
            id="prof-first-name"
            type="text"
            required
            bind:value={firstName}
            placeholder="Contoh: Budi"
            class="input-field"
          />
        </div>

        <div>
          <label for="prof-last-name" class="label-field">Nama Belakang</label>
          <input
            id="prof-last-name"
            type="text"
            bind:value={lastName}
            placeholder="Contoh: Santoso"
            class="input-field"
          />
        </div>

        <div>
          <label for="prof-username" class="label-field">
            Username <span class="text-rose-600">*</span>
          </label>
          <input
            id="prof-username"
            type="text"
            required
            autocapitalize="none"
            spellcheck="false"
            bind:value={username}
            placeholder="contoh: budi.santoso"
            class="input-field"
          />
          {#if username && !usernameStatus.valid}
            <p class="text-[11px] text-rose-600 mt-1">{usernameStatus.message}</p>
          {:else}
            <p class="text-[11px] text-slate-500 mt-1">
              Unik secara global. Login tetap menggunakan email terdaftar Anda.
            </p>
          {/if}
        </div>

        <div>
          <label for="prof-whatsapp" class="label-field">
            No. HP / WhatsApp <span class="text-rose-600">*</span>
          </label>
          <input
            id="prof-whatsapp"
            type="tel"
            inputmode="tel"
            required
            bind:value={whatsapp}
            placeholder="0812xxxxxxxx"
            class="input-field"
          />
        </div>

        <div>
          <label for="prof-gender" class="label-field">
            Gender <span class="text-rose-600">*</span>
          </label>
          <select id="prof-gender" required bind:value={gender} class="input-field">
            <option value="">-- Pilih Gender --</option>
            {#each GENDER_OPTIONS as g (g)}
              <option value={g}>{g}</option>
            {/each}
          </select>
        </div>

        <div>
          <label for="prof-birth-date" class="label-field">
            Tanggal Lahir <span class="text-rose-600">*</span>
          </label>
          <input
            id="prof-birth-date"
            type="date"
            required
            max={todayISO}
            bind:value={birthDate}
            class="input-field"
          />
        </div>

        <div>
          <label for="prof-education" class="label-field">Level Pendidikan</label>
          <select id="prof-education" bind:value={educationLevel} class="input-field">
            <option value="">-- Pilih Level Pendidikan --</option>
            {#each EDUCATION_LEVELS as edu (edu)}
              <option value={edu}>{edu}</option>
            {/each}
          </select>
        </div>

        <div>
          <label for="prof-marital" class="label-field">Status Menikah</label>
          <select id="prof-marital" bind:value={maritalStatus} class="input-field">
            <option value="">-- Pilih Status Menikah --</option>
            {#each MARITAL_STATUS_OPTIONS as status (status)}
              <option value={status}>{status}</option>
            {/each}
          </select>
        </div>
      </div>

      <div class="pt-2 flex flex-col sm:flex-row sm:justify-end gap-2">
        <button
          type="submit"
          disabled={savingProfile}
          class="w-full sm:w-auto rounded-lg bg-teal-700 hover:bg-teal-800 text-white px-5 py-2.5 text-sm font-semibold shadow-sm transition-colors touch-manipulation disabled:opacity-60"
        >
          {savingProfile ? 'Menyimpan...' : 'Simpan Perubahan'}
        </button>
      </div>
    </form>
  </section>

  <!-- Keamanan Akun: Ubah Password -->
  <section class="bg-white rounded-2xl border border-slate-200 shadow-sm p-4 sm:p-6">
    <div class="mb-4">
      <h2 class="text-base sm:text-lg font-bold text-slate-900">Keamanan Akun</h2>
      <p class="text-xs text-slate-500 mt-0.5">
        Ganti password login secara berkala untuk menjaga keamanan akun Anda (minimal 8 karakter).
      </p>
    </div>

    <form onsubmit={handleChangePassword} class="space-y-4">
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label for="prof-new-pass" class="label-field">Password Baru</label>
          <div class="relative">
            <input
              id="prof-new-pass"
              type={showNewPass ? 'text' : 'password'}
              autocomplete="new-password"
              bind:value={newPassword}
              placeholder="Minimal 8 karakter"
              class="input-field pr-14"
            />
            <button
              type="button"
              onclick={() => (showNewPass = !showNewPass)}
              class="absolute right-2.5 top-1/2 -translate-y-1/2 text-xs font-medium text-teal-700 hover:text-teal-900 touch-manipulation py-1 px-1.5"
            >
              {showNewPass ? 'Tutup' : 'Lihat'}
            </button>
          </div>
        </div>

        <div>
          <label for="prof-confirm-pass" class="label-field">Konfirmasi Password Baru</label>
          <div class="relative">
            <input
              id="prof-confirm-pass"
              type={showConfirmPass ? 'text' : 'password'}
              autocomplete="new-password"
              bind:value={confirmPassword}
              placeholder="Ulangi password baru"
              class="input-field pr-14"
            />
            <button
              type="button"
              onclick={() => (showConfirmPass = !showConfirmPass)}
              class="absolute right-2.5 top-1/2 -translate-y-1/2 text-xs font-medium text-teal-700 hover:text-teal-900 touch-manipulation py-1 px-1.5"
            >
              {showConfirmPass ? 'Tutup' : 'Lihat'}
            </button>
          </div>
        </div>
      </div>

      {#if passwordError}
        <div class="rounded-lg bg-rose-50 border border-rose-200 px-3 py-2 text-xs text-rose-700">
          {passwordError}
        </div>
      {/if}

      <div class="flex flex-col sm:flex-row sm:justify-end">
        <button
          type="submit"
          disabled={changingPassword}
          class="w-full sm:w-auto rounded-lg bg-slate-800 hover:bg-slate-900 text-white px-5 py-2.5 text-sm font-semibold transition-colors touch-manipulation disabled:opacity-60"
        >
          {changingPassword ? 'Memperbarui Password...' : 'Ubah Password'}
        </button>
      </div>
    </form>
  </section>

  <!-- Informasi Kepegawaian (Read-Only) -->
  <section class="bg-slate-50 rounded-2xl border border-slate-200 p-4 sm:p-6">
    <div class="mb-3">
      <h2 class="text-base font-bold text-slate-800">Informasi Kepegawaian</h2>
      <p class="text-xs text-slate-500 mt-0.5">
        Data berikut hanya dapat diubah oleh Admin. Hubungi Admin jika terdapat ketidaksesuaian.
      </p>
    </div>

    <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
      <div class="bg-white rounded-xl border border-slate-200 p-3">
        <div class="text-[11px] font-medium text-slate-500">Email Terdaftar</div>
        <div class="font-semibold text-slate-800 break-all mt-0.5">{user.email || '-'}</div>
      </div>
      <div class="bg-white rounded-xl border border-slate-200 p-3">
        <div class="text-[11px] font-medium text-slate-500">NIP</div>
        <div class="font-semibold text-slate-800 mt-0.5">{user.nip || '-'}</div>
      </div>
      <div class="bg-white rounded-xl border border-slate-200 p-3">
        <div class="text-[11px] font-medium text-slate-500">Role Akun</div>
        <div class="flex flex-wrap gap-1 mt-1">
          {#each roleLabels as lbl (lbl)}
            <span class="inline-flex text-[11px] font-semibold uppercase px-2 py-0.5 rounded-full bg-teal-50 text-teal-700 border border-teal-200">
              {lbl}
            </span>
          {/each}
        </div>
      </div>
      <div class="bg-white rounded-xl border border-slate-200 p-3">
        <div class="text-[11px] font-medium text-slate-500">Unit / Ruangan Tugas</div>
        <div class="font-medium text-slate-800 mt-0.5">
          {unitNames.length > 0 ? unitNames.join(', ') : 'Semua / Tidak dibatasi'}
        </div>
      </div>
    </div>
  </section>
</div>

<!-- Modal Preview Zoom Pass Foto -->
<Modal open={showPhotoModal} title="Pass Foto Profil" onClose={() => (showPhotoModal = false)}>
  {#if photoUrl}
    <div class="flex flex-col items-center gap-3">
      <img
        src={photoUrl}
        alt="Pass Foto {displayFullName}"
        class="max-h-[70vh] w-auto rounded-xl object-contain border border-slate-200 shadow-sm"
      />
      <p class="text-xs text-slate-500">{displayFullName}</p>
    </div>
  {/if}
</Modal>
