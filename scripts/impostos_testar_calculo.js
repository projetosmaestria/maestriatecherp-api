#!/usr/bin/env node
/*
 * Fase 2 do plano de impostos: roda o MOTOR PURO (services/impostos/calculo/item.js) sobre o corpus e compara com os valores que o
 * SAX desktop gravou. Usa a regra gravada no próprio item (não resolve regra), isolando a matemática da escolha de regra.
 *
 *   node scripts/impostos_testar_calculo.js [--mostrar=3] [--consumo-nota] [--so=<grupo>] [--todos]
 *
 *   --consumo-nota  usa o "para consumo" da NOTA (como a tela) em vez do consumidor final do cadastro (como o serviço)
 *   --todos         inclui itens de transações sem tributos, flags de frete/desconto ignorados pelo serviço etc. (por padrão ficam de fora)
 *   --so=<grupo>    só um grupo de cenário (ex.: st_mva)
 *
 * Não acessa banco: lê test/impostos/golden/c*.json (local, não versionado). Comparação em 2 casas (o desktop grava 2); a diferença de
 * 1 centavo é contada à parte.
 */
const path = require('path');
const fs = require('fs');
const { calcularItemImposto } = require('../services/impostos/calculo/item');
const { D, roundDec } = require('../services/impostos/dinheiro');

const GOLDEN = path.join(__dirname, '..', 'test', 'impostos', 'golden');
const arg = (n, padrao) => { const a = process.argv.find((x) => x.startsWith(`--${n}=`)); return a ? a.split('=')[1] : padrao; };
const mostrar = Number(arg('mostrar', 3));
const consumoNota = process.argv.includes('--consumo-nota');
const todos = process.argv.includes('--todos');
const so = arg('so', null);

const sim = (v) => v === 'S';
const CAMPOS = [
	['base_ipi', 'baseIPI'], ['valor_ipi', 'valorIPI'], ['base_icms', 'baseICMS'], ['valor_icms', 'valorICMS'], ['valor_rec_icms', 'valorRecolhimento'],
	['base_subst', 'baseICMSST'], ['valor_subst', 'valorICMSST'], ['base_pis', 'basePIS'], ['valor_pis', 'valorPIS'], ['base_cofins', 'baseCOFINS'],
	['valor_cofins', 'valorCOFINS'], ['base_fcp', 'baseFCP'], ['valor_fcp', 'valorFCP'], ['valor_difal', 'valorDIFAL'],
];

/** Monta entrada do motor a partir do item gravado pelo desktop. */
function montar(caso) {
	const i = caso.item; const d = caso.documento;
	return {
		item: {
			bruto: D(i.total), desconto: D(i.valor_desconto), frete: D(i.frete), seguro: D(i.seguro), outrasDespesas: D(i.outras_desp),
			quantidade: D(i.quantidade), fatorQuantidade: D(1),   // QUANTIDADE já está em unidade base
			lei400IPI: sim(i.lei_400_ipi), incidenciaLei400IPI: D(i.inc_lei_400_ipi),
		},
		regras: {
			ipi: { cstIPI: i.cst_ipi || '', tipoTributIPI: i.tipo_tribut_ipi || 'A', aliqValIPI: D(i.aliq_val_ipi), freteBaseIPI: i.frete_ipi || 'N', subtrairDescontoBaseIPI: sim(i.subtrai_desconto_base_ipi) },
			icms: {
				aliqICMS: D(i.aliq_icms), incidICMS: D(i.inci_icms), diferICMS: D(i.difer), recICMS: D(i.rec_icms), cst: i.cst || '',
				aliqSubst: D(i.aliq_subst), incidSubst: D(i.incid_subst), margemSubst: D(i.marg_subst), aplicMVA: i.aplic_mva || 'A',
				aliqSubtr: D(i.aliq_subtr), incidSubtr: D(i.incid_subtr), pautaSubst: D(i.pauta_subst), ctm: caso.regra_extra.ctm || '',
				somarTotalIpiBaseIcmsSt: sim(i.somar_total_ipi_base_icmsst), somarIpiBaseIcmsPresumido: sim(i.somar_ipi_base_icms_presumido),
				calcularAliquotaDIFAL: sim(i.calcular_aliquota_difal), aliquotaDIFAL: D(i.aliquota_difal), incidenciaDIFAL: D(i.incidencia_difal),
			},
			cofins: {
				aliqCofins: D(i.aliq_cofins), aliqPIS: D(i.aliq_pis), somaFreteBase: i.frete_cofins || 'N', incidenciaPIS: Number(i.incidencia_pis), incidenciaCOFINS: Number(i.incidencia_cofins),
				incidenciaIPIPIS: sim(i.incidencia_ipi_pis), incidenciaIPICOFINS: sim(i.incidencia_ipi_cofins),
				subtrairICMSSTBaseCofins: sim(i.subtrair_icmsst_base_cofins), subtrairICMSSTBasePIS: sim(i.subtrair_icmsst_base_pis),
			},
			fcp: { regra: Number(i.regra_fcp) || 0, aliquota: D(i.aliq_fcp) },
		},
		ctx: {
			empresa: { regimeTributario: d.emitente.regime, tipoDescontoTributos: d.emitente.tipo_desconto_tributos },
			destinatario: { consumidorFinal: consumoNota ? !!d.nf_para_consumo : !!d.destinatario.consumidor_final },
			ctmCliente: D(0), stUnitUltimaEntrada: D(0),
		},
	};
}

const placar = {}; const exemplos = {}; const pulos = {}; let total = 0; let usados = 0; let casosExatos = 0;
const pular = (m) => { pulos[m] = (pulos[m] || 0) + 1; };

for (const f of fs.readdirSync(GOLDEN).filter((x) => /^c\d+\.json$/.test(x))) {
	const corpus = JSON.parse(fs.readFileSync(path.join(GOLDEN, f), 'utf8'));
	for (const caso of corpus.casos) {
		total++;
		const i = caso.item; const d = caso.documento;
		if (so && !caso.grupos.includes(so)) continue;
		if (!todos) {
			if (d.ent_sai !== 'S') { pular('não é saída'); continue; }
			if (!d.transacao_aplica_tributos) { pular('transação sem tributos'); continue; }
			if (caso.grupos.length === 1 && caso.grupos[0] === 'sem_imposto') { pular('sem imposto'); continue; }
			if ((i.soma_frete_base_icms === 'N' && (i.frete + i.seguro + i.outras_desp) > 0) || (i.subtrair_desconto_base_icms === 'N' && i.valor_desconto > 0)) { pular('flag de frete/desconto da regra (o serviço ignora)'); continue; }
			if (i.subtrair_icmsst_base_cofins === 'S' || i.subtrair_icmsst_base_pis === 'S') { pular('subtrai ST da base PIS/COFINS (precisa da última entrada)'); continue; }
			if ((caso.regra_extra.ctm || '') === 'C' && Number(i.aliq_subst) > 0) { pular('ST variante CTM (precisa do CNAE do cliente)'); continue; }
		}
		usados++;
		const { item, regras, ctx } = montar(caso);
		const r = calcularItemImposto(item, regras, ctx);
		let tudoOk = true;
		for (const [campoEsperado, campoMotor] of CAMPOS) {
			// DIFAL é gravado com 4 casas (não arredondado); os demais campos têm 2
			const casas = campoEsperado === 'valor_difal' ? 4 : 2;
			const calc = roundDec(r[campoMotor], casas).toNumber();
			const esp = Number(caso.esperado[campoEsperado] || 0);
			const dif = Math.abs(calc - esp);
			const cat = dif < 0.0001 ? 'exato' : dif < 0.0101 ? '1 centavo' : 'diferente';
			placar[campoEsperado] = placar[campoEsperado] || { exato: 0, '1 centavo': 0, diferente: 0 };
			placar[campoEsperado][cat]++;
			if (cat !== 'exato') tudoOk = false;
			if (cat === 'diferente') { (exemplos[campoEsperado] = exemplos[campoEsperado] || []).length < mostrar && exemplos[campoEsperado].push({ ref: caso.ref, grupos: caso.grupos.join(','), motor: calc, desktop: esp }); }
		}
		if (tudoOk) casosExatos++;
	}
}

console.log(`modo: ${consumoNota ? 'consumo da NOTA (tela)' : 'consumidor final do CADASTRO (serviço)'}${todos ? ' | TODOS os itens' : ''}`);
console.log(`itens no corpus: ${total} | comparados: ${usados} | itens com TODOS os campos exatos: ${casosExatos} (${(100 * casosExatos / Math.max(usados, 1)).toFixed(1)}%)`);
console.log('excluídos:', pulos);
console.log('\ncampo'.padEnd(18), 'exato  1 cent  diferente   % exato');
for (const [campo] of CAMPOS) {
	const p = placar[campo]; if (!p) continue;
	const t = p.exato + p['1 centavo'] + p.diferente;
	console.log(campo.padEnd(17), String(p.exato).padStart(5), String(p['1 centavo']).padStart(7), String(p.diferente).padStart(10), `   ${(100 * p.exato / t).toFixed(1)}%`);
}
if (mostrar) { console.log('\nexemplos de diferença (> 1 centavo):'); for (const [k, v] of Object.entries(exemplos)) { console.log(k); for (const x of v) console.log('  ', JSON.stringify(x)); } }
