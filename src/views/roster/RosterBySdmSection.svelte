<script>
  import { computeShiftDurations, formatHoursID } from '../../services/adminService.js';
  import { normalizeShiftSlots } from '../../services/rosterService.js';
  import { formatDateID, getMonthNameID } from '../../utils/format.js';
  import {
    applyCustomUserOrder,
    getDaysInMonth,
    getShiftBadgeClass,
    readSavedOrderForRole
  } from './rosterHelpers.js';

  let {
    currentUser,
    roleMeta,
    roleUsers = [],
    year,
    month,
    activeShifts = [],
    rosterMap = {},
    userNameByUid = {}
  } = $props();

  let selectedUid = $state('');

  let days = $derived(getDaysInMonth(year, month));
  let shiftDefByCode = $derived(Object.fromEntries(activeShifts.map((sh) => [sh.code, sh])));
  let shiftIndexByCode = $derived(Object.fromEntries(activeShifts.map((sh, idx) => [sh.code, idx])));

  let summaryData = $derived.by(() => {
    const makeEmptyCounts = () => Object.fromEntries(activeShifts.map((sh) => [sh.code, 0]));
    const summaryByUid = {};
    for (const staff of roleUsers) {
      summaryByUid[staff.uid] = {
        uid: staff.uid,
        name: staff.name,
        counts: makeEmptyCounts(),
        total: 0,
        items: []
      };
    }

    for (const d of days) {
      const r = rosterMap[d.iso];
      if (!r?.shifts) continue;
      for (const sh of activeShifts) {
        const slots = normalizeShiftSlots(r.shifts[sh.code]);
        for (const slot of slots) {
          if (!summaryByUid[slot.uid]) {
            summaryByUid[slot.uid] = {
              uid: slot.uid,
              name: userNameByUid[slot.uid] || slot.name || slot.uid,
              counts: makeEmptyCounts(),
              total: 0,
              items: []
            };
          }
          const rekan = slots
            .filter((other) => other.uid !== slot.uid)
            .map((other) => userNameByUid[other.uid] || other.name)
            .filter(Boolean);

          summaryByUid[slot.uid].counts[sh.code] =
            (summaryByUid[slot.uid].counts[sh.code] || 0) + 1;
          summaryByUid[slot.uid].total += 1;
          summaryByUid[slot.uid].items.push({
            iso: d.iso,
            dayName: d.dayName,
            isWeekend: d.isWeekend,
            shiftCode: sh.code,
            rekan: rekan.join(', '),
            note: r.note || ''
          });
        }
      }
    }

    const savedOrderUids = readSavedOrderForRole(roleMeta?.roleId);
    const list = Object.values(summaryByUid);
    const allSummaries =
      savedOrderUids.length > 0
        ? applyCustomUserOrder(list, savedOrderUids)
        : list.sort((a, b) => b.total - a.total || a.name.localeCompare(b.name, 'id'));

    return { summaryByUid, allSummaries, makeEmptyCounts };
  });

  $effect(() => {
    const { summaryByUid, allSummaries } = summaryData;
    if (!selectedUid || !summaryByUid[selectedUid]) {
      if (currentUser?.uid && summaryByUid[currentUser.uid]) {
        selectedUid = currentUser.uid;
      } else {
        selectedUid = allSummaries[0]?.uid || '';
      }
    }
  });

  let activeSummary = $derived(
    summaryData.summaryByUid[selectedUid] || {
      name: '-',
      counts: summaryData.makeEmptyCounts(),
      total: 0,
      items: []
    }
  );

  let activeHours = $derived.by(() => {
    let gross = 0;
    let effective = 0;
    for (const sh of activeShifts) {
      const cnt = activeSummary.counts[sh.code] || 0;
      const dur = computeShiftDurations(sh);
      gross += cnt * dur.grossHours;
      effective += cnt * dur.effectiveHours;
    }
    return { gross, effective };
  });

  let shiftCodeHeader = $derived(activeShifts.map((s) => s.code).join(' / '));
  let shiftCountSummary = $derived(activeShifts.map((s) => activeSummary.counts[s.code] || 0).join(' / '));
</script>

<div class="space-y-4">
  <div class="card p-4 flex flex-wrap items-end gap-3">
    <div class="flex-1 min-w-[220px]">
      <label class="label-field" for="sdm-picker">Pilih SDM {roleMeta.label}</label>
      <select id="sdm-picker" class="input-field" bind:value={selectedUid}>
        {#if summaryData.allSummaries.length === 0}
          <option value="">Belum ada data {roleMeta.label}</option>
        {:else}
          {#each summaryData.allSummaries as s (s.uid)}
            <option value={s.uid}>{s.name} ({s.total} shift)</option>
          {/each}
        {/if}
      </select>
    </div>
  </div>

  <div class="grid grid-cols-2 lg:grid-cols-6 gap-3">
    <div class="card p-3.5">
      <div class="text-xs font-semibold uppercase text-slate-500">Total Jaga</div>
      <div class="text-xl font-bold text-slate-800 mt-1">{activeSummary.total} Shift</div>
    </div>
    <div class="card p-3.5">
      <div class="text-xs font-semibold uppercase text-slate-500 truncate">{shiftCodeHeader}</div>
      <div class="text-xl font-bold text-slate-800 mt-1">{shiftCountSummary}</div>
    </div>
    <div class="card p-3.5 col-span-1 lg:col-span-2">
      <div class="text-xs font-semibold uppercase text-slate-500">Total Jam Kerja</div>
      <div class="text-xl font-bold text-indigo-700 mt-1">{formatHoursID(activeHours.gross)}</div>
    </div>
    <div class="card p-3.5 col-span-1 lg:col-span-2">
      <div class="text-xs font-semibold uppercase text-slate-500">Jam Kerja Efektif</div>
      <div class="text-xl font-bold text-teal-700 mt-1">{formatHoursID(activeHours.effective)}</div>
    </div>
  </div>

  <div class="grid grid-cols-1 lg:grid-cols-12 gap-4">
    <!-- Detail Jadwal SDM Terpilih -->
    <div class="card p-4 lg:col-span-7 space-y-3">
      <h3 class="text-sm font-bold text-slate-800">
        Jadwal Jaga {roleMeta.label}: {activeSummary.name} ({getMonthNameID(month)} {year})
      </h3>

      {#if activeSummary.items.length === 0}
        <div class="py-6 text-center text-sm text-slate-500">Belum ada jadwal jaga pada bulan ini.</div>
      {:else}
        <!-- Card Mobile -->
        <div class="md:hidden divide-y divide-slate-100 -mx-1">
          {#each activeSummary.items as it, idx (`${it.iso}_${it.shiftCode}_${idx}`)}
            <div class="px-2 py-2.5 space-y-1">
              <div class="flex items-center justify-between gap-2">
                <span class="text-xs font-semibold {it.isWeekend ? 'text-rose-700' : 'text-slate-800'}">
                  {formatDateID(it.iso)} <span class="text-slate-400">({it.dayName})</span>
                </span>
                <span class={getShiftBadgeClass(it.shiftCode, shiftIndexByCode[it.shiftCode] || 0)}>
                  {shiftDefByCode[it.shiftCode]?.label || it.shiftCode}
                </span>
              </div>
              {#if it.rekan}
                <div class="text-xs text-slate-600">Rekan: {it.rekan}</div>
              {/if}
              {#if it.note}
                <div class="text-[11px] text-slate-500">Catatan: {it.note}</div>
              {/if}
            </div>
          {/each}
        </div>

        <!-- Tabel Desktop -->
        <div class="hidden md:block overflow-x-auto">
          <table class="w-full text-xs sm:text-sm">
            <thead>
              <tr class="border-b border-slate-200 text-xs uppercase text-slate-500">
                <th class="py-2 px-2 text-left">Tanggal</th>
                <th class="py-2 px-2 text-center">Shift</th>
                <th class="py-2 px-2 text-left">Rekan Jaga</th>
                <th class="py-2 px-2 text-left">Catatan</th>
              </tr>
            </thead>
            <tbody>
              {#each activeSummary.items as it, idx (`${it.iso}_${it.shiftCode}_${idx}`)}
                <tr class="border-b border-slate-100">
                  <td class="py-2 px-2 whitespace-nowrap font-medium {it.isWeekend ? 'text-rose-700' : 'text-slate-800'}">
                    {formatDateID(it.iso)} <span class="text-xs text-slate-400">({it.dayName})</span>
                  </td>
                  <td class="py-2 px-2 text-center">
                    <span class={getShiftBadgeClass(it.shiftCode, shiftIndexByCode[it.shiftCode] || 0)}>
                      {shiftDefByCode[it.shiftCode]?.label || it.shiftCode}
                    </span>
                  </td>
                  <td class="py-2 px-2 text-xs text-slate-700">{it.rekan || '-'}</td>
                  <td class="py-2 px-2 text-xs text-slate-500">{it.note || '-'}</td>
                </tr>
              {/each}
            </tbody>
          </table>
        </div>
      {/if}
    </div>

    <!-- Rekap Jaga Semua SDM -->
    <div class="card p-4 lg:col-span-5 space-y-3 h-fit">
      <h3 class="text-sm font-bold text-slate-800">Rekap Jaga Semua {roleMeta.label}</h3>

      {#if summaryData.allSummaries.length === 0}
        <div class="py-6 text-center text-sm text-slate-500">
          Belum ada petugas role {roleMeta.label}.
        </div>
      {:else}
        <!-- Card Mobile -->
        <div class="md:hidden divide-y divide-slate-100 -mx-1">
          {#each summaryData.allSummaries as s (s.uid)}
            <button
              type="button"
              onclick={() => (selectedUid = s.uid)}
              class="w-full text-left px-2.5 py-2.5 flex items-center justify-between gap-2 touch-manipulation {s.uid === selectedUid
                ? 'bg-teal-50/80 font-semibold'
                : 'hover:bg-slate-50'}"
            >
              <div class="min-w-0">
                <div class="text-xs font-semibold text-slate-800 truncate">{s.name}</div>
                <div class="text-[11px] text-slate-500 flex flex-wrap gap-2 mt-0.5">
                  {#each activeShifts as sh (sh.code)}
                    <span>{sh.code}: <strong>{s.counts[sh.code] || 0}</strong></span>
                  {/each}
                </div>
              </div>
              <span class="badge-green shrink-0">{s.total} shift</span>
            </button>
          {/each}
        </div>

        <!-- Tabel Desktop -->
        <div class="hidden md:block overflow-x-auto">
          <table class="w-full text-xs sm:text-sm">
            <thead>
              <tr class="border-b border-slate-200 text-xs uppercase text-slate-500">
                <th class="py-2 px-2 text-left">Nama</th>
                {#each activeShifts as sh (sh.code)}
                  <th class="py-2 px-1.5 text-center">{sh.code}</th>
                {/each}
                <th class="py-2 px-1.5 text-center">Total</th>
              </tr>
            </thead>
            <tbody>
              {#each summaryData.allSummaries as s (s.uid)}
                <tr
                  onclick={() => (selectedUid = s.uid)}
                  class="border-b border-slate-100 cursor-pointer hover:bg-teal-50/50 {s.uid === selectedUid
                    ? 'bg-teal-50/80 font-semibold'
                    : ''}"
                >
                  <td class="py-2 px-2 text-slate-800">{s.name}</td>
                  {#each activeShifts as sh (sh.code)}
                    <td class="py-2 px-1.5 text-center">{s.counts[sh.code] || 0}</td>
                  {/each}
                  <td class="py-2 px-1.5 text-center font-bold text-teal-700">{s.total}</td>
                </tr>
              {/each}
            </tbody>
          </table>
        </div>
      {/if}
    </div>
  </div>
</div>
