const { ler, filho, todos, primeiro, caminho, valor } = require('./xml');

/*
 * NF-e (XML autorizado, nfeProc) → dados do DANFE, já formatados para impressão. Função pura: não lê banco nem gera
 * PDF (danfe/pdf.js desenha). Segue os campos do DANFE do Manual de Orientação do Contribuinte (Anexo II, leiaute 4.00).
 */

const MOD_FRETE = {
	0: '0-Por conta do Rem', 1: '1-Por conta do Dest', 2: '2-Por conta de Terceiros', 3: '3-Próprio por conta do Rem',
	4: '4-Próprio por conta do Dest', 9: '9-Sem Frete',
};

const num = (v) => { const n = Number(String(v || '').replace(',', '.')); return Number.isFinite(n) ? n : 0; };
const fmt = (v, casas = 2) => num(v).toLocaleString('pt-BR', { minimumFractionDigits: casas, maximumFractionDigits: casas });
/** Quantidade/valor unitário com as casas do XML (mínimo `min`, até 10). */
const fmtVar = (v, min = 2) => { const casas = Math.min(10, Math.max(min, (String(v || '').split('.')[1] || '').replace(/0+$/, '').length)); return fmt(v, casas); };

function documento(v) {
	const d = String(v || '').replace(/\D/g, '');
	if (d.length === 14) return d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5');
	if (d.length === 11) return d.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4');
	return String(v || '');
}
const cep = (v) => { const d = String(v || '').replace(/\D/g, ''); return d.length === 8 ? `${d.slice(0, 5)}-${d.slice(5)}` : String(v || ''); };
function fone(v) {
	const d = String(v || '').replace(/\D/g, '');
	if (!/[1-9]/.test(d)) return ''; // "(00) 0000-0000" de preenchimento
	if (d.length === 11) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
	if (d.length === 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
	return String(v || '');
}
/** Data (e hora) do XML ("2026-11-18T10:20:30-03:00" ou "2026-11-18") no horário dele, sem converter o fuso. */
function dataBr(v) { const m = String(v || '').match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${m[3]}/${m[2]}/${m[1]}` : ''; }
function horaDe(v) { const m = String(v || '').match(/T(\d{2}:\d{2}:\d{2})/); return m ? m[1] : ''; }
const chaveFormatada = (c) => String(c || '').replace(/\D/g, '').replace(/(\d{4})(?=\d)/g, '$1 ');
const numeroNf = (n) => String(Number(n) || 0).padStart(9, '0').replace(/^(\d{3})(\d{3})(\d{3})$/, '$1.$2.$3');

/** Endereço em uma linha: "Rua X, 10 - Compl". */
function enderecoTexto(e) {
	return [[valor(e, 'xLgr'), valor(e, 'nro')].filter(Boolean).join(', '), valor(e, 'xCpl')].filter(Boolean).join(' - ');
}

/** ICMS do item (o primeiro grupo dentro de imposto/ICMS): { orig, cst, base, aliq, valor, baseSt, valorSt }. */
function icmsDoItem(imposto) {
	const grupo = filho(imposto, 'ICMS');
	const g = grupo && grupo.filhos[0];
	if (!g) return { orig: '', cst: '', base: 0, aliq: 0, valor: 0 };
	return {
		orig: valor(g, 'orig'), cst: valor(g, 'CST') || valor(g, 'CSOSN'),
		base: num(valor(g, 'vBC')), aliq: num(valor(g, 'pICMS')), valor: num(valor(g, 'vICMS')),
	};
}
function ipiDoItem(imposto) {
	const ipi = filho(imposto, 'IPI');
	const trib = filho(ipi, 'IPITrib');
	return { aliq: num(valor(trib, 'pIPI')), valor: num(valor(trib, 'vIPI')) };
}

function itens(infNFe) {
	return todos(infNFe, 'det').map((det) => {
		const p = filho(det, 'prod');
		const imp = filho(det, 'imposto');
		const icms = icmsDoItem(imp);
		const ipi = ipiDoItem(imp);
		const descricao = [valor(p, 'xProd'), valor(det, 'infAdProd')].filter(Boolean).join(' - ');
		return {
			item: Number(det.atributos.nItem) || 0,
			codigo: valor(p, 'cProd'), descricao, ncm: valor(p, 'NCM'), cst: `${icms.orig}${icms.cst}`, cfop: valor(p, 'CFOP'),
			unidade: valor(p, 'uCom'), quantidade: fmtVar(valor(p, 'qCom'), 2), unitario: fmtVar(valor(p, 'vUnCom'), 2),
			total: fmt(valor(p, 'vProd')), desconto: num(valor(p, 'vDesc')) ? fmt(valor(p, 'vDesc')) : '',
			base_icms: fmt(icms.base), valor_icms: fmt(icms.valor), valor_ipi: fmt(ipi.valor),
			aliq_icms: fmt(icms.aliq), aliq_ipi: fmt(ipi.aliq),
		};
	});
}

/** XML da NF-e (nfeProc ou NFe) → dados do DANFE. Lança Error quando não é uma NF-e. */
function lerDanfe(xmlTexto, { cancelada = false } = {}) {
	const raiz = ler(xmlTexto);
	const infNFe = primeiro(raiz, 'infNFe');
	if (!infNFe) throw new Error('O XML não é de uma NF-e (sem infNFe).');
	const ide = filho(infNFe, 'ide');
	const emit = filho(infNFe, 'emit');
	const enderEmit = filho(emit, 'enderEmit');
	const dest = filho(infNFe, 'dest');
	const enderDest = filho(dest, 'enderDest');
	const total = caminho(infNFe, 'total/ICMSTot');
	const transp = filho(infNFe, 'transp');
	const transporta = filho(transp, 'transporta');
	const veic = filho(transp, 'veicTransp');
	const vol = filho(transp, 'vol');
	const issqn = caminho(infNFe, 'total/ISSQNtot');
	const infProt = primeiro(raiz, 'infProt');
	const infAdic = filho(infNFe, 'infAdic');
	const chave = String(infNFe.atributos.Id || '').replace(/^NFe/, '') || valor(infProt, 'chNFe');
	const dhSaiEnt = valor(ide, 'dhSaiEnt') || valor(ide, 'dSaiEnt');

	return {
		chave, chave_formatada: chaveFormatada(chave), modelo: valor(ide, 'mod'),
		numero: numeroNf(valor(ide, 'nNF')), serie: String(Number(valor(ide, 'serie')) || 0).padStart(3, '0'),
		tipo: valor(ide, 'tpNF') === '0' ? '0' : '1', natureza: valor(ide, 'natOp'),
		homologacao: valor(ide, 'tpAmb') === '2', contingencia: !['', '1'].includes(valor(ide, 'tpEmis')), cancelada,
		paisagem: valor(ide, 'tpImp') === '2',
		emissao: dataBr(valor(ide, 'dhEmi') || valor(ide, 'dEmi')), saida: dataBr(dhSaiEnt), hora_saida: horaDe(dhSaiEnt) || valor(ide, 'hSaiEnt'),
		protocolo: infProt ? `${valor(infProt, 'nProt')} - ${dataBr(valor(infProt, 'dhRecbto'))} ${horaDe(valor(infProt, 'dhRecbto'))}`.trim() : '',
		emitente: {
			nome: valor(emit, 'xNome'), fantasia: valor(emit, 'xFant'), documento: documento(valor(emit, 'CNPJ') || valor(emit, 'CPF')),
			ie: valor(emit, 'IE'), ie_st: valor(emit, 'IEST'), im: valor(emit, 'IM'),
			endereco: enderecoTexto(enderEmit), bairro: valor(enderEmit, 'xBairro'), cep: cep(valor(enderEmit, 'CEP')),
			municipio: valor(enderEmit, 'xMun'), uf: valor(enderEmit, 'UF'), fone: fone(valor(enderEmit, 'fone')),
		},
		destinatario: {
			nome: valor(dest, 'xNome'), documento: documento(valor(dest, 'CNPJ') || valor(dest, 'CPF') || valor(dest, 'idEstrangeiro')),
			ie: valor(dest, 'IE'), endereco: enderecoTexto(enderDest), bairro: valor(enderDest, 'xBairro'), cep: cep(valor(enderDest, 'CEP')),
			municipio: valor(enderDest, 'xMun'), uf: valor(enderDest, 'UF'), fone: fone(valor(enderDest, 'fone')),
		},
		duplicatas: todos(caminho(infNFe, 'cobr'), 'dup').map((d) => ({ numero: valor(d, 'nDup'), vencimento: dataBr(valor(d, 'dVenc')), valor: fmt(valor(d, 'vDup')) })),
		totais: {
			base_icms: fmt(valor(total, 'vBC')), valor_icms: fmt(valor(total, 'vICMS')), base_st: fmt(valor(total, 'vBCST')), valor_st: fmt(valor(total, 'vST')),
			importacao: fmt(valor(total, 'vII')), icms_remet: fmt(valor(total, 'vICMSUFRemet')), fcp_dest: fmt(valor(total, 'vFCPUFDest')),
			pis: fmt(valor(total, 'vPIS')), produtos: fmt(valor(total, 'vProd')), frete: fmt(valor(total, 'vFrete')), seguro: fmt(valor(total, 'vSeg')),
			desconto: fmt(valor(total, 'vDesc')), outras: fmt(valor(total, 'vOutro')), ipi: fmt(valor(total, 'vIPI')), icms_dest: fmt(valor(total, 'vICMSUFDest')),
			tributos: fmt(valor(total, 'vTotTrib')), cofins: fmt(valor(total, 'vCOFINS')), nota: fmt(valor(total, 'vNF')),
		},
		transporte: {
			nome: valor(transporta, 'xNome'), frete: MOD_FRETE[valor(transp, 'modFrete')] || valor(transp, 'modFrete'), antt: valor(veic, 'RNTC'),
			placa: valor(veic, 'placa'), uf_placa: valor(veic, 'UF'), documento: documento(valor(transporta, 'CNPJ') || valor(transporta, 'CPF')),
			endereco: valor(transporta, 'xEnder'), municipio: valor(transporta, 'xMun'), uf: valor(transporta, 'UF'), ie: valor(transporta, 'IE'),
			quantidade: valor(vol, 'qVol'), especie: valor(vol, 'esp'), marca: valor(vol, 'marca'), numeracao: valor(vol, 'nVol'),
			peso_bruto: valor(vol, 'pesoB') ? fmtVar(valor(vol, 'pesoB'), 3) : '', peso_liquido: valor(vol, 'pesoL') ? fmtVar(valor(vol, 'pesoL'), 3) : '',
		},
		issqn: issqn ? { im: valor(emit, 'IM'), servicos: fmt(valor(issqn, 'vServ')), base: fmt(valor(issqn, 'vBC')), valor: fmt(valor(issqn, 'vISS')) } : null,
		itens: itens(infNFe),
		informacoes: [valor(infAdic, 'infAdFisco'), valor(infAdic, 'infCpl')].filter(Boolean).join(' ').replace(/\s*;\s*/g, '; ').trim(),
	};
}

module.exports = { lerDanfe, documento, chaveFormatada, numeroNf, fmt, fmtVar, dataBr, horaDe };
