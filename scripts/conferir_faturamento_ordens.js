#!/usr/bin/env node
/*
 * Conferência do faturamento das ordens de aluguel do SAX Web contra o que o SAX desktop gravou.
 *
 * SÓ PARA A BASE DE TESTE LOCAL (cópia de cliente). Nada fica gravado: tudo roda numa única transação que termina em
 * ROLLBACK, sempre (inclusive em erro); cada ordem roda num SAVEPOINT desfeito logo depois da comparação. As contagens
 * das tabelas tocadas são conferidas antes e depois (os AUTO_INCREMENT avançam no InnoDB mesmo com rollback; isso não
 * grava registro nenhum).
 *
 * Para cada ordem já FATURADA pelo desktop: lê o movimento (mvto_locacoes), as ligações (locacao_ct_receb) e os títulos
 * (ct_receb ligados e os agrupadores), roda services/imobiliaria/ordem_locacao_faturamento.faturar(..., { definitivo: true,
 * conferencia: true }) — que apaga os títulos da ordem e refaz tudo como o desktop faz no início do faturamento — e
 * compara campo a campo (sem IDs, datas de lançamento e códigos gerados). O documento, o valor e o vencimento do título do
 * desktop vêm da linha de inclusão do log (trigger de ct_receb), porque o boleto e as baixas mudam esses campos depois.
 *
 * Uso: node scripts/conferir_faturamento_ordens.js <prefixo> <ordem>[,<ordem>...] [--detalhe] [--usuario 38]
 * Ex.: node scripts/conferir_faturamento_ordens.js ingaempreendimentos 7775,7808,7342
 * Não imprime nomes nem documentos de pessoas (só códigos, valores e o tipo da diferença); --detalhe mostra os textos.
 */
require('dotenv').config();
const contexto = require('../utils/contexto_requisicao');

const args = process.argv.slice(2);
const prefixo = args[0];
const lista = String(args[1] || '').split(',').map((x) => parseInt(x, 10)).filter((x) => x > 0);
const detalhe = args.includes('--detalhe');
const iUsuario = args.indexOf('--usuario');
const usuario = iUsuario >= 0 ? Number(args[iUsuario + 1]) : 0;

if (!prefixo || !lista.length) {
	console.error('Uso: node scripts/conferir_faturamento_ordens.js <prefixo> <ordem>[,<ordem>...] [--detalhe]');
	process.exit(1);
}
if (!/^(localhost|127\.0\.0\.1)$/.test(String(process.env.DB_LOCAL_HOST || ''))) {
	console.error('Conferência só na base local (DB_LOCAL_HOST=localhost no .env).');
	process.exit(1);
}

const empresa = { cnpj: null, prefixo, ip: 'localhost' };

contexto.executar({ empresa, userId: usuario }, async () => {
	const { QueryTypes } = require('sequelize');
	const principal = require('../databases/sq_principal');
	const faturamento = require('../services/imobiliaria/ordem_locacao_faturamento');
	const calc = require('../services/imobiliaria/ordem_locacao_calculo');
	const FIN = `\`${prefixo}_financeiro\``;
	const XLOG = `\`${prefixo}_xlog\``;

	const q = (t, sql, replacements = {}) => principal.query(sql, { replacements, type: QueryTypes.SELECT, transaction: t });
	const txt = (v) => (Buffer.isBuffer(v) ? v.toString('latin1') : String(v ?? ''));
	const n2 = (v) => (Number(v) || 0).toFixed(2);
	const data = (v) => String(v ?? '').slice(0, 10);

	async function contagens(t) {
		const [r] = await q(t, `SELECT (SELECT COUNT(*) FROM mvto_locacoes) mvto, (SELECT COUNT(*) FROM locacao_ct_receb) ligacoes,
			(SELECT COUNT(*) FROM ${FIN}.ct_receb) titulos, (SELECT COUNT(*) FROM ordens_locacoes_contratoadm) contratos,
			(SELECT COUNT(*) FROM ${XLOG}.log) log,
			(SELECT CAST(CONCAT(COUNT(*), ':', IFNULL(SUM(CRC32(CONCAT_WS('|', ID_ORDEM, SITUACAO, DATA_FATURAMENTO))), 0)) AS CHAR) FROM ordens_locacao_parcelas) ordens,
			(SELECT IFNULL(SUM(CRC32(CONCAT_WS('|', ID_CONTROLE, SITUACAO, LIG_ID_MVTO_LOCA))), 0) FROM locacao_parcelas) parcelas,
			(SELECT IFNULL(SUM(CRC32(CONCAT_WS('|', ID_CONTROLE, SITUACAO, LIG_ID_MVTO_LOCA))), 0) FROM locacao_decimo) decimos,
			(SELECT IFNULL(SUM(CRC32(CONCAT_WS('|', ID_CONTROLE, SITUACAO, LIG_ID_MVTO_LOCA))), 0) FROM locacao_extras) extras,
			(SELECT IFNULL(SUM(CRC32(CONCAT_WS('|', ID_CONTROLE, SITUACAO, LIG_ID_MVTO_LOCA))), 0) FROM locacao_faturloja) faturloja,
			(SELECT IFNULL(SUM(CRC32(CONCAT_WS('|', CODIGO, AGRUP_DESTINO, DESCONTO))), 0) FROM ${FIN}.ct_receb) agrup`);
		return r;
	}

	// ---------------------------------------------------------------- leitura do que a ordem tem gravado

	async function lerOrdem(t, ordem) {
		const movimentos = await q(t, `SELECT ID_CONTROLE id, LIG_ID_LOCACAO loc, LIG_ID_IMOVEL imovel, IFNULL(LIG_ID_PROPRIETARIO, 0) prop, TIPO_LANCAMENTO tipo,
			DECIMO decimo, PARCELA parcela, VALOR valor, BASE_CALCULO_IR base, ALIQ_IRRF aliq, REPASSAR repassar, PERC_TAXA_ADM perc, IFNULL(LIG_ID_SERVICO, 0) servico,
			OBSERVACAO obs, DEB_CRE debcre, VALOR_ALUGUEL aluguel, VALOR_DESCONTO desconto, SOMA_BASE_IR soma, IFNULL(LIG_TIPO_RECEBIMENTO, 0) tiprec,
			DATE_FORMAT(VENCIMENTO, '%Y-%m-%d') venc, DATA_REFER refer, EMPRESA_ASSUME assume, VALOR_ORIGINAL original, BASE_ORIGINAL base_original,
			IFNULL(TAXA_TIPO_LANCAMENTO, '') taxa_tipo, IFNULL(LIG_ID_CONTROLE_TAXA, 0) controle_taxa, EXERCICIO ano, COMPETENCIA mes, TIPO_IMOVEL tipo_imovel,
			IMOVEIS_AGRUPADOS agrupados, DEFINITIVO definitivo, DATE_FORMAT(DATA_LANCAMENTO, '%Y-%m-%d') _lanc
			FROM mvto_locacoes WHERE LIG_ID_ORDEM = :ordem ORDER BY ID_CONTROLE`, { ordem });
		const ligacoes = await q(t, `SELECT LIG_CODIGO_CT_RECEB titulo, LIG_ID_MVTO_LOCA mvto, LIG_ID_CONTROLE_PARCELA controle, DECIMO decimo,
			LIG_ID_PROPRIETARIO prop, IFNULL(LIG_ID_LOCACAO, 0) loc, IFNULL(LIG_ID_IMOVEL, 0) imovel FROM locacao_ct_receb WHERE LIG_ID_ORDEM_LOCACAO = :ordem
			AND BAIXA_PARCIAL <> 'S'`, { ordem }); // as de baixa parcial são do contas a receber, não do faturamento
		const codigos = [...new Set(ligacoes.map((l) => Number(l.titulo)).filter((x) => x > 0))];
		let titulos = [];
		if (codigos.length) {
			titulos = await q(t, `SELECT CODIGO codigo, FILIAL filial, DOCUMENTO documento, CLIENTE cliente, VALOR valor, DATE_FORMAT(VENCIMENTO, '%Y-%m-%d') venc,
				PARCELA parcela, TIPO_RECEBIMENTO tiprec, COMPETENCIA competencia, HISTORICO historico, CENTRO_CUSTO plano, AGRUP_ORIGEM origem, AGRUP_DESTINO destino,
				DATE_FORMAT(DATA_LANCAMENTO, '%Y-%m-%d') lancamento
				FROM ${FIN}.ct_receb WHERE CODIGO IN (:codigos)`, { codigos });
			const grupos = [...new Set(titulos.map((x) => Number(x.destino)).filter((x) => x > 0))];
			if (grupos.length) {
				const agrupadores = await q(t, `SELECT CODIGO codigo, FILIAL filial, DOCUMENTO documento, CLIENTE cliente, VALOR valor, DATE_FORMAT(VENCIMENTO, '%Y-%m-%d') venc,
					PARCELA parcela, TIPO_RECEBIMENTO tiprec, COMPETENCIA competencia, HISTORICO historico, CENTRO_CUSTO plano, AGRUP_ORIGEM origem, AGRUP_DESTINO destino,
					DATE_FORMAT(DATA_LANCAMENTO, '%Y-%m-%d') lancamento
					FROM ${FIN}.ct_receb WHERE AGRUP_ORIGEM IN (:grupos)`, { grupos });
				titulos = titulos.concat(agrupadores);
			}
		}
		return { movimentos, ligacoes, titulos };
	}

	/** Documento, valor e vencimento com que o título foi incluído (linha do trigger de inclusão no log). */
	async function valoresDeInclusao(t, titulos) {
		const porData = new Map();
		for (const x of titulos) {
			if (!porData.has(x.lancamento)) porData.set(x.lancamento, new Set());
			porData.get(x.lancamento).add(Number(x.codigo));
		}
		const mapa = new Map();
		for (const [dia, codigos] of porData) {
			if (!dia || dia.startsWith('0000')) continue;
			const linhas = await q(t, `SELECT HISTORICO h FROM ${XLOG}.log WHERE DATA = :dia AND APELIDO = 'MYSQL' AND ACAO = '1'
				AND HISTORICO LIKE 'INCLUSAO DO CONTAS A RECEBER (CT_RECEB) CODIGO=%'`, { dia });
			for (const l of linhas) {
				const h = txt(l.h);
				const m = /CODIGO=(\d+) DOCUMENTO=(.*?) VALOR=([\d.-]+) VALOR_PAGO=.*? VENCIMENTO=(\S+)/.exec(h);
				if (m && codigos.has(Number(m[1]))) mapa.set(Number(m[1]), { documento: m[2], valor: m[3], venc: m[4] });
			}
		}
		return mapa;
	}

	// ---------------------------------------------------------------- normalização e comparação

	const CAMPOS_MVTO = ['valor', 'base', 'aliq', 'repassar', 'perc', 'obs', 'debcre', 'aluguel', 'desconto', 'soma', 'tiprec', 'venc', 'refer', 'assume',
		'original', 'base_original', 'taxa_tipo', 'ano', 'mes', 'tipo_imovel', 'agrupados', 'definitivo'];
	const chaveMvto = (m) => [m.loc, m.prop, m.tipo, m.decimo, m.servico, m.imovel, m.parcela].join('/');
	function normMvto(m, porId) {
		const base = {};
		for (const c of CAMPOS_MVTO) base[c] = ['valor', 'base', 'aliq', 'perc', 'aluguel', 'desconto', 'original', 'base_original'].includes(c) ? (m[c] === null ? '' : n2(m[c])) : txt(m[c]);
		const taxaDe = Number(m.controle_taxa) ? porId.get(Number(m.controle_taxa)) : null;
		base.taxa_de = taxaDe ? chaveMvto(taxaDe) : '';
		return base;
	}

	/** Pareia por chave (mesma chave: na ordem de gravação) e devolve as diferenças { texto, rotulo, chave, campo, a, b, ra, rb }. */
	function comparar(rotulo, desktop, web, chave, normalizar, sensiveis) {
		const grupos = (lista) => {
			const g = new Map();
			for (const x of lista) {
				const k = chave(x);
				if (!g.has(k)) g.set(k, []);
				g.get(k).push(x);
			}
			return g;
		};
		const gd = grupos(desktop);
		const gw = grupos(web);
		const difs = [];
		for (const k of new Set([...gd.keys(), ...gw.keys()])) {
			const a = gd.get(k) || [];
			const b = gw.get(k) || [];
			for (let i = 0; i < Math.max(a.length, b.length); i++) {
				if (!a[i]) { difs.push({ texto: `${rotulo} ${k}: só no SAX Web`, rotulo, chave: k, rb: b[i] }); continue; }
				if (!b[i]) { difs.push({ texto: `${rotulo} ${k}: só no desktop`, rotulo, chave: k, ra: a[i] }); continue; }
				const na = normalizar(a[i]);
				const nb = normalizar(b[i]);
				for (const campo of Object.keys(na)) {
					if (na[campo] === nb[campo]) continue;
					const mostra = detalhe || !sensiveis.includes(campo);
					difs.push({
						texto: `${rotulo} ${k} ${campo}: desktop ${mostra ? JSON.stringify(na[campo]) : '(texto)'} | web ${mostra ? JSON.stringify(nb[campo]) : '(texto)'}`
							+ (!mostra ? ` [${diferencaTexto(na[campo], nb[campo])}]` : ''),
						rotulo, chave: k, campo, a: na[campo], b: nb[campo], ra: a[i], rb: b[i], na, nb,
					});
				}
			}
		}
		return difs;
	}

	/**
	 * Diferenças com causa conhecida que não é do SAX Web (dado ou regra que mudou depois do faturamento): devolve o motivo
	 * ou null. ctx: { faturada (data do faturamento no desktop), tabelas (IR do mês), irExplicado (Set loc/prop) }.
	 */
	async function explicar(t, d, ctx) {
		const { faturada } = ctx;
		// Título editado depois no contas a receber (o desktop grava o histórico em maiúsculas ao alterar o título)
		if (d.rotulo === 'título' && d.na && d.na.historico !== d.nb.historico && d.na.historico.toUpperCase() === d.nb.historico.toUpperCase()) {
			return d.campo === 'historico' ? 'histórico igual, só em maiúsculas: título editado depois no contas a receber' : 'título editado depois no contas a receber (histórico em maiúsculas)';
		}
		// Título do 13º editado depois: histórico sem o "DOBRADO " do início (e o que mais foi mudado junto)
		if (d.rotulo === 'título' && d.na && d.nb.historico.startsWith('DOBRADO ') && d.nb.historico.slice(8).toUpperCase() === d.na.historico.toUpperCase()) {
			return 'título editado depois no contas a receber (histórico sem o "DOBRADO" do início)';
		}
		// Histórico do movimento/título que só muda no CNPJ/CPF do proprietário ou do locatário: cadastro alterado depois
		const semDocumentos = (x) => String(x).replace(/\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}|\d{3}\.\d{3}\.\d{3}-\d{2}/g, '#');
		if (['obs', 'historico'].includes(d.campo) && semDocumentos(d.a) === semDocumentos(d.b)) {
			return 'só o CNPJ/CPF do proprietário ou do locatário mudou: cadastro alterado depois do faturamento';
		}
		// Tipo de recebimento do movimento: até 25/05/2026 (853f035f3) o desktop não usava o da parcela quando a ordem não tinha tipo
		if (d.rotulo === 'mvto' && d.campo === 'tiprec' && d.a === '0' && faturada < '2026-05-25') {
			return 'ordem sem tipo de recebimento: o desktop anterior a 25/05/2026 (853f035f3) não usava o tipo da parcela';
		}
		// Valor do título alterado depois no contas a receber e o histórico reescrito com o valor novo (em maiúsculas)
		if (d.rotulo === 'título' && d.campo === 'historico' && d.ra._valorAtual !== d.na.valor) {
			const fmtBr = (v) => Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
			const reescrito = d.a.toUpperCase().split(fmtBr(d.ra._valorAtual)).join(fmtBr(d.na.valor));
			if (reescrito === d.b.toUpperCase() || reescrito.replace(/\s+/g, ' ') === d.b.toUpperCase().replace(/\s+/g, ' ')) {
				return `valor do título alterado depois no contas a receber (${fmtBr(d.na.valor)} → ${fmtBr(d.ra._valorAtual)}) e histórico reescrito`;
			}
		}
		// Documento do faturamento de loja/extra de imóvel com nome longo: até 13/07/2026 (commit 8b2078aba) o desktop montava no formato da parcela
		if (d.rotulo === 'título' && d.campo === 'documento' && faturada < '2026-07-13') {
			const m = /^(.*)\/00-\d+$/.exec(d.a.replace(/(\.\d+)+$/, ''));
			const w = /^(FT|EX)(.*)\/\d{6}$/.exec(d.b.replace(/(\.\d+)+$/, ''));
			if (m && w && m[1] === w[2]) return 'documento de faturamento de loja/extra no formato da parcela: desktop anterior a 13/07/2026 (commit 8b2078aba)';
		}
		// Ligação título x movimento sem locação/imóvel: o desktop só grava esses campos desde 30/01/2026 (commit 4c5682682)
		if (d.rotulo === 'título' && d.campo === 'ligacao' && faturada < '2026-01-31' && /:\d+\/0\/0\//.test(d.a)
			&& d.a.replace(/:(\d+)\/0\/0\//g, ':$1//') === d.b.replace(/:(\d+)\/\d+\/\d+\//g, ':$1//')) {
			return 'ligação título x movimento sem locação e imóvel: desktop anterior a 30/01/2026 (commit 4c5682682)';
		}
		// Valor do aluguel do imóvel (locacao_imoveis.VALOR_LOCACAO) reajustado depois do faturamento
		if (d.rotulo === 'mvto' && d.campo === 'aluguel' && ['FT', 'X', 'E', 'EX', 'IR'].includes(String(d.ra.tipo))) {
			const [rj] = await q(t, `SELECT VALOR_ANTERIOR a, VALOR_REAJUSTADO r, DATE_FORMAT(DATA_CALCULO, '%Y-%m-%d') d FROM mvto_reajustes WHERE LIG_ID_LOCACAO = :loc AND LIG_ID_IMOVEL = :imovel
				AND DATA_CALCULO > :faturada AND DEFINITIVO = 'S' ORDER BY DATA_CALCULO LIMIT 1`, { loc: Number(d.ra.loc), imovel: Number(d.ra.imovel), faturada });
			if (rj) return `valor da locação reajustado em ${rj.d}, depois do faturamento (${n2(rj.a)} → ${n2(rj.r)})`;
		}
		// IRRF pela regra anterior: o cálculo do IR 2026 (desconto simplificado e redutor) entrou no desktop em 06/02/2026 (def6714dd),
		// foi revisto em 02 e 04/03/2026 (21abbbd96, 237907115) e a isenção pelo redutor corrigida em 10/11/2026 (1b1770589)
		if (d.rotulo === 'mvto' && String((d.ra || d.rb).tipo) === 'IR' && (d.campo === 'valor' || !d.campo) && faturada < '2026-11-10') {
			const m = d.ra || d.rb;
			const base = Number(m.base) || 0;
			let irAnterior = 0;
			if (String(m.decimo) === 'S') {
				const [a] = await q(t, `SELECT IFNULL(SUM(VALOR), 0) v FROM mvto_locacoes WHERE EXERCICIO = :ano AND COMPETENCIA = :mes AND LIG_ID_LOCACAO = :loc
					AND LIG_ID_PROPRIETARIO = :prop AND DECIMO = 'N' AND TIPO_LANCAMENTO = 'IR'`, { ano: Number(m.ano), mes: Number(m.mes), loc: Number(m.loc), prop: Number(m.prop) });
				irAnterior = Number(a.v) || 0;
			}
			const antigo = calc.calcularImpostoAnterior(base, ctx.tabelas.irpf).valor;
			const novo = calc.calcularImposto2026(base, ctx.tabelas).valor;
			const esperadoAntigo = antigo > 0 ? antigo - irAnterior : antigo;
			const esperadoNovo = novo > 0 ? novo - irAnterior : novo;
			const desktop = d.ra ? Number(d.ra.valor) : 0;
			const web = d.rb ? Number(d.rb.valor) : 0;
			const confereWeb = d.rb ? Math.abs(calc.dec2(esperadoNovo) - web) <= 0.011 : esperadoNovo <= 10;
			// Versão de 06/02/2026 (def6714dd), antes da tabela de redução existir (02/03/2026): alíquota da faixa sobre a base, sem dedução
			const faixa = (ctx.tabelas.irpf ? ctx.tabelas.irpf.faixas : []).find((f) => base <= f.final && base >= f.inicial && f.faixa > 1);
			const fevereiro = faixa ? (base * faixa.aliquota) / 100 : 0;
			const esperadoFevereiro = fevereiro > 0 ? fevereiro - irAnterior : fevereiro;
			if (d.ra && faturada >= '2026-02-06' && faturada < '2026-03-02' && confereWeb && Math.abs(calc.dec2(esperadoFevereiro) - desktop) <= 0.011) {
				ctx.irExplicado.set(`${m.loc}/${m.prop}`, 'IRRF pela versão de 06/02/2026 do IR 2026');
				return `IRRF pela versão de 06/02/2026 do cálculo do IR 2026 (def6714dd: alíquota sem dedução, sem tabela de redução): base ${n2(base)}, desktop ${n2(calc.dec2(esperadoFevereiro))}, regra atual ${n2(calc.dec2(esperadoNovo))}`;
			}
			const confereDesktop = d.ra ? Math.abs(calc.dec2(esperadoAntigo) - desktop) <= 0.011 : esperadoAntigo <= 10;
			if (confereDesktop && confereWeb) {
				ctx.irExplicado.set(`${m.loc}/${m.prop}`, 'IRRF pela regra anterior');
				return `IRRF pela regra anterior ao IR 2026: base ${n2(base)}, regra anterior ${n2(calc.dec2(esperadoAntigo))}, regra atual ${n2(calc.dec2(esperadoNovo))}`;
			}
		}
		// IRRF alterado depois no desktop para "empresa assume" (menu Editar movimento de IRRF): valor zero e original guardado
		if (d.rotulo === 'mvto' && d.ra && String(d.ra.tipo) === 'IR' && String(d.ra.assume) === 'S' && (!d.rb || String(d.rb.assume) !== 'S')) {
			ctx.irExplicado.set(`${d.ra.loc}/${d.ra.prop}`, 'IRRF alterado depois para "empresa assume"');
			return 'IRRF alterado depois no desktop para "empresa assume" (Editar movimento de IRRF)';
		}
		// 13º: base do IR = base das parcelas do mesmo mês + 13º − taxa; parcela do mês estornada e faturada de novo depois muda a base
		if (d.rotulo === 'mvto' && d.campo === 'base' && String(d.ra.decimo) === 'S' && String(d.ra.tipo) === 'P') {
			const [p] = await q(t, `SELECT DATE_FORMAT(MAX(DATA_LANCAMENTO), '%Y-%m-%d') d FROM mvto_locacoes WHERE EXERCICIO = :ano AND COMPETENCIA = :mes AND LIG_ID_LOCACAO = :loc
				AND LIG_ID_PROPRIETARIO = :prop AND DECIMO = 'N' AND TIPO_LANCAMENTO = 'P'`, { ano: Number(d.ra.ano), mes: Number(d.ra.mes), loc: Number(d.ra.loc), prop: Number(d.ra.prop) });
			if (p && p.d && p.d > faturada) return `parcela do mesmo mês estornada e faturada de novo em ${p.d}, depois do 13º (base do IR do 13º muda)`;
			if (p && !p.d) return 'parcela do mesmo mês estornada depois (não há mais lançamento dela): a base do IR do 13º muda';
		}
		// Lançamento só no desktop cujo item (parcela, 13º, extra, faturamento de loja) não está mais na ordem: estornado/desligado depois
		if (d.rotulo === 'mvto' && !d.campo && d.ra && !d.rb) {
			const m = d.ra;
			const tipo = String(m.tipo);
			const tabela = ['E', 'EX'].includes(tipo) ? 'locacao_extras' : (['F', 'FT'].includes(tipo) ? 'locacao_faturloja' : (String(m.decimo) === 'S' ? 'locacao_decimo' : 'locacao_parcelas'));
			const [n] = await q(t, `SELECT COUNT(*) n FROM ${tabela} WHERE LIG_ID_ORDEM = :ordem AND LIG_ID_LOCACAO = :loc AND SITUACAO <> 'C'`, { ordem: ctx.ordem, loc: Number(m.loc) });
			if (Number(n.n) === 0) {
				ctx.irExplicado.set(`${m.loc}/${m.prop}`, 'item estornado/desligado da ordem depois');
				return `${tabela.replace('locacao_', '')} da locação ${m.loc} não está mais na ordem: estornado/desligado depois do faturamento`;
			}
		}
		// Taxa do 13º: o desktop grava como base a do registro anterior (variável reaproveitada); registro anterior estornado depois
		if (d.rotulo === 'mvto' && d.campo === 'base' && String(d.ra.decimo) === 'S' && String(d.ra.tipo) === 'X') {
			const ids = ctx.idsDesktop;
			const i = ids.indexOf(Number(d.ra.id));
			if (i > 0 && ids[i - 1] !== Number(d.ra.id) - 1) return 'base da taxa do 13º herdada do registro anterior (como o desktop), que foi estornado depois (há lançamentos ausentes antes dele)';
		}
		// Lançamento incluído na ordem depois do faturamento ou por outra rotina do desktop (sem o " Ordem: N" do faturamento)
		if (d.rotulo === 'mvto' && !d.campo && d.ra && !d.rb && ((d.ra._lanc && d.ra._lanc > faturada) || !/ Ordem: \d+$/i.test(txt(d.ra.obs)))) {
			ctx.irExplicado.set(`${d.ra.loc}/${d.ra.prop}`, 'lançamento que não é do faturamento');
			return d.ra._lanc > faturada ? `lançamento incluído na ordem em ${d.ra._lanc}, depois do faturamento` : 'lançamento ligado à ordem por outra rotina do desktop (histórico sem o " Ordem: N" do faturamento)';
		}
		// Extra faturado à parte: até 11/06/2026 (dc22e31d9, chamado 51247) o histórico levava "ALU: valor"
		if (d.rotulo === 'mvto' && d.campo === 'obs' && faturada < '2026-06-11' && d.a.replace(/ALU: [\d.]+,\d{2} /, '') === d.b) {
			ctx.irExplicado.set(`${d.ra.loc}/${d.ra.prop}`, 'histórico do extra com "ALU:" (desktop anterior a 11/06/2026)');
			return 'histórico do extra com "ALU:", retirado do desktop em 11/06/2026 (dc22e31d9, chamado 51247)';
		}
		// Locatário da locação trocado depois do faturamento (cadastro da locação alterado)
		if (d.rotulo === 'título' && d.campo === 'cliente') {
			for (const k of locProps(d)) {
				const [l] = await q(t, `SELECT LIG_ID_LOCATARIO c, DATE_FORMAT(DATA_ALTERACAO, '%Y-%m-%d') a FROM locacoes WHERE ID_LOCACAO = :loc`, { loc: Number(k.split('/')[0]) });
				if (l && String(l.c) === d.b && l.a > faturada) {
					ctx.irExplicado.set(`${k.split('/')[0]}/*`, 'locatário da locação trocado depois');
					return `locatário da locação ${k.split('/')[0]} trocado depois do faturamento (locação alterada em ${l.a})`;
				}
			}
		}
		// 13º antes de 17/11/2026 (03f9edcbf): valor e taxa calculados sobre o total da locação com a quota e a % de taxa de um box só
		if (d.rotulo === 'mvto' && d.campo === 'valor' && String(d.ra.decimo) === 'S' && String(d.ra.tipo) === 'X' && faturada < '2026-11-17') {
			const m = d.ra;
			const boxes = await q(t, `SELECT so.QUOTA_SOCIO qt, so.TAXA_DECIMO_PERC tx, (SELECT SUM(L2.VALOR) FROM locacao_decimo L2 JOIN box_socios s2 ON s2.LIG_ID_BOX = L2.LIG_ID_IMOVEL
					WHERE L2.LIG_ID_ORDEM = :ordem AND L2.LIG_ID_LOCACAO = :loc AND s2.LIG_CODIGO_SOCIO = :prop) total
				FROM locacao_decimo LP JOIN box_socios so ON so.LIG_ID_BOX = LP.LIG_ID_IMOVEL WHERE LP.LIG_ID_ORDEM = :ordem AND LP.LIG_ID_LOCACAO = :loc AND so.LIG_CODIGO_SOCIO = :prop`,
			{ ordem: ctx.ordem, loc: Number(m.loc), prop: Number(m.prop) });
			const desktop = Number(m.valor);
			for (const b of boxes) {
				const total = Number(b.total) || 0;
				const taxa = calc.roundTo2(calc.x87.div(calc.x87.mul(calc.x87.mul(total, Number(b.qt)), Number(b.tx)), 10000));
				if (String(m.tipo) === 'X' && Math.abs(taxa - desktop) <= 0.011) {
					ctx.irExplicado.set(`${m.loc}/${m.prop}`, '13º com quota e taxa de um box só (desktop antes de 17/11/2026)');
					ctx.irExplicado.set(`${m.loc}/*`, '13º com quota e taxa de um box só (desktop antes de 17/11/2026)');
					return `taxa do 13º pela regra anterior a 17/11/2026 (03f9edcbf: total da locação × quota ${n2(b.qt)} × taxa ${n2(b.tx)}% de um box só = ${n2(taxa)}); regra atual, box a box`;
				}
			}
		}
		const lp = locProps(d);
		// Locação desaprovada ou inativada depois do faturamento: o filtro do faturamento não a encontra mais
		if (!d.campo && d.ra && !d.rb) {
			for (const k of lp) {
				const [l] = await q(t, `SELECT ATIVO a, DATE_FORMAT(DATA_APROVACAO, '%Y-%m-%d') ap FROM locacoes WHERE ID_LOCACAO = :loc`, { loc: Number(k.split('/')[0]) });
				if (l && (String(l.a) !== 'True' || !l.ap || l.ap.startsWith('0000'))) {
					ctx.irExplicado.set(k, 'locação desaprovada ou inativada depois');
					return `locação ${k.split('/')[0]} ${String(l.a) !== 'True' ? 'inativada' : 'desaprovada'} depois do faturamento`;
				}
			}
		}
		// Agrupamento aluguel + 13º feito pelo desktop e cancelado depois no contas a receber
		if (d.rotulo === 'título' && ((!d.campo && d.rb && !d.ra && String(d.chave).startsWith('AGRUPADOR')) || (d.campo === 'agrupamento' && d.a === '' && d.b === 'agrupado'))) {
			for (const k of lp) {
				const [loc, prop] = k.split('/');
				const [inc] = await q(t, `SELECT HISTORICO h FROM ${XLOG}.log WHERE DATA >= :faturada AND APELIDO = 'MYSQL' AND ACAO = '1'
					AND HISTORICO LIKE :padrao LIMIT 1`, { faturada, padrao: `INCLUSAO DO CONTAS A RECEBER (CT_RECEB) CODIGO=% DOCUMENTO=%/${calc.pad(prop, 3)}/${calc.pad(loc, 3)}/%ag VALOR=%` });
				if (inc) {
					const codigo = Number((/CODIGO=(\d+)/.exec(txt(inc.h)) || [])[1]);
					const [existe] = await q(t, `SELECT CODIGO FROM ${FIN}.ct_receb WHERE CODIGO = :codigo`, { codigo });
					if (!existe) return 'agrupamento aluguel + 13º feito pelo desktop e cancelado depois no contas a receber';
				}
			}
		}
		// Documento já usado por outro título incluído depois do faturamento: o SAX Web acrescenta .1, .2... como o desktop
		const semAg = (x) => String(x).replace(/ag$/, '');
		if (d.rotulo === 'título' && d.campo === 'documento' && semAg(d.b).startsWith(`${semAg(d.a)}.`)) {
			const [outro] = await q(t, `SELECT CODIGO FROM ${FIN}.ct_receb WHERE DOCUMENTO = :doc AND DATA_LANCAMENTO >= :faturada LIMIT 1`, { doc: semAg(d.a), faturada });
			if (outro) return 'documento já usado por outro título incluído depois do faturamento (o SAX Web acrescenta .1, como o desktop)';
		}
		// Ordem sem tipo de recebimento dos títulos: o tipo foi informado depois no título
		if (d.rotulo === 'título' && d.campo === 'tiprec' && d.b === '0' && d.a !== '0') return 'ordem sem tipo de recebimento: tipo informado depois no título';
		return null;
	}

	/** Locação/proprietário de uma diferença ("loc/prop"). */
	function locProps(d) {
		if (d.rotulo === 'mvto') return [`${(d.ra || d.rb).loc}/${(d.ra || d.rb).prop}`];
		return [...new Set([...String(d.chave).matchAll(/(\d+)\/(\d+)\/(?:P|EX|FT|E|F)\//g)].map((x) => `${x[1]}/${x[2]}`))];
	}

	/** Diferença que é consequência de outra já explicada na mesma locação e proprietário (valor líquido, histórico, título). */
	function consequenciaDoIR(d, ctx) {
		// Base da taxa do 13º herdada do registro anterior (como o desktop): se o anterior tem diferença explicada, esta também
		if (d.rotulo === 'mvto' && d.campo === 'base' && d.ra && String(d.ra.tipo) === 'X' && String(d.ra.decimo) === 'S') {
			const i = ctx.idsDesktop.indexOf(Number(d.ra.id));
			if (i > 0 && ctx.mvtoExplicados.has(ctx.idsDesktop[i - 1])) return 'base da taxa do 13º herdada do registro anterior (como o desktop), que tem diferença explicada';
		}
		if (!ctx.irExplicado.size) return null;
		const lps = locProps(d);
		const k = lps.find((x) => ctx.irExplicado.has(x)) || lps.map((x) => `${x.split('/')[0]}/*`).find((x) => ctx.irExplicado.has(x));
		const campos = ['valor', 'obs', 'historico', 'base', 'aliq', 'agrupamento', 'ligacao', undefined];
		// Locação alterada depois (locatário trocado, parcelas recalculadas): o documento leva o total de parcelas da locação
		if (k && /locatário da locação/.test(ctx.irExplicado.get(k))) campos.push('documento');
		if (k && campos.includes(d.campo)) return `consequência: ${ctx.irExplicado.get(k)} (mesma locação)`;
		return null;
	}

	/** Onde dois textos começam a diferir (sem mostrar nomes): posição e os trechos de números/rótulos próximos. */
	function diferencaTexto(a, b) {
		let i = 0;
		while (i < a.length && i < b.length && a[i] === b[i]) i++;
		const limpa = (s) => s.slice(Math.max(0, i - 12), i + 28).replace(/[A-Za-zÀ-ÿ]{4,}(?![:])/g, (p) => (/^(REF|PROP|LOC|ALU|DESC|TAXA|EXTRA|FATUR|BASE|DOBRADO|Ordem|Agrupamento|LOJA)$/.test(p) ? p : '…'));
		return `pos ${i}: "${limpa(a)}" x "${limpa(b)}"`;
	}

	function titulosComChave(dados, inclusao) {
		const mvtoPorId = new Map(dados.movimentos.map((m) => [Number(m.id), m]));
		const ligPorTitulo = new Map();
		for (const l of dados.ligacoes) {
			const m = mvtoPorId.get(Number(l.mvto));
			const k = m ? `${chaveMvto(m)}` : `mvto?${l.prop}/${l.loc}`;
			if (!ligPorTitulo.has(Number(l.titulo))) ligPorTitulo.set(Number(l.titulo), []);
			ligPorTitulo.get(Number(l.titulo)).push({ k: `${k}|lig:${l.prop}/${l.decimo}/${l.controle}`, ligacao: `${k}:${l.prop}/${l.loc}/${l.imovel}/${l.decimo}/${l.controle}` });
		}
		return dados.titulos.map((x) => {
			const inc = inclusao ? inclusao.get(Number(x.codigo)) : null;
			let chave;
			if (Number(x.origem) > 0) {
				const originais = dados.titulos.filter((o) => Number(o.destino) === Number(x.origem)).map((o) => (ligPorTitulo.get(Number(o.codigo)) || []).map((l) => l.k).join('+')).sort();
				chave = `AGRUPADOR[${originais.join(' & ')}]`;
			} else chave = (ligPorTitulo.get(Number(x.codigo)) || [{ k: 'sem ligação' }]).map((l) => l.k).sort().join(' & ');
			const ligacao = (ligPorTitulo.get(Number(x.codigo)) || []).map((l) => l.ligacao).sort().join(' & ');
			return {
				chave,
				cliente: String(x.cliente), documento: inc ? inc.documento : txt(x.documento), valor: inc ? n2(inc.valor) : n2(x.valor), venc: inc ? inc.venc : data(x.venc),
				parcela: String(x.parcela), tiprec: String(x.tiprec), competencia: txt(x.competencia), historico: txt(x.historico), _valorAtual: n2(x.valor), ligacao, agrupamento: Number(x.origem) > 0 ? 'agrupador' : (Number(x.destino) > 0 ? 'agrupado' : ''),
			};
		});
	}

	// ---------------------------------------------------------------- execução

	const t = await principal.transaction();
	const resultado = [];
	let antes;
	try {
		antes = await contagens(t);
		for (const ordem of lista) {
			await principal.query('SAVEPOINT conferencia', { transaction: t });
			try {
				const [o] = await q(t, 'SELECT SITUACAO s, LIG_ID_FILIAL f, DATE_FORMAT(DATA_REFER_FATUR, \'%Y-%m-%d\') r, DATE_FORMAT(DATA_FATURAMENTO, \'%Y-%m-%d\') d FROM ordens_locacao_parcelas WHERE ID_ORDEM = :ordem', { ordem });
				if (!o) { resultado.push({ ordem, status: 'não encontrada', difs: [] }); continue; }
				const desktop = await lerOrdem(t, ordem);
				const inclusao = await valoresDeInclusao(t, desktop.titulos);
				const tabelas = await faturamento.tabelasIR(t, o.r);
				const r = await faturamento.faturar({ userId: usuario }, ordem, { definitivo: true, conferencia: true, transaction: t });
				const web = await lerOrdem(t, ordem);
				const porIdD = new Map(desktop.movimentos.map((m) => [Number(m.id), m]));
				const porIdW = new Map(web.movimentos.map((m) => [Number(m.id), m]));
				const brutas = [
					...comparar('mvto', desktop.movimentos.map((m) => ({ ...m, _p: porIdD })), web.movimentos.map((m) => ({ ...m, _p: porIdW })), chaveMvto, (m) => normMvto(m, m._p), ['obs', 'agrupados']),
					...comparar('título', titulosComChave(desktop, inclusao), titulosComChave(web, null), (x) => x.chave,
						(x) => Object.fromEntries(Object.entries(x).filter(([c]) => c !== 'chave' && !c.startsWith('_'))), ['historico', 'documento']),
				];
				const ctx = {
					faturada: o.d || '', tabelas, irExplicado: new Map(), ordem, idsDesktop: desktop.movimentos.map((m) => Number(m.id)), mvtoExplicados: new Set(),
				};
				const motivos = [];
				for (const d of brutas) motivos.push(await explicar(t, d, ctx));
				const marcar = (d) => { if (d.rotulo === 'mvto' && d.ra) ctx.mvtoExplicados.add(Number(d.ra.id)); };
				brutas.forEach((d, i) => { if (motivos[i]) marcar(d); });
				// Consequências em cadeia (ex.: base herdada do registro anterior), até não mudar mais
				for (let mudou = true; mudou;) {
					mudou = false;
					brutas.forEach((d, i) => {
						if (motivos[i]) return;
						const motivo = consequenciaDoIR(d, ctx);
						if (motivo) { motivos[i] = motivo; marcar(d); mudou = true; }
					});
				}
				const difs = brutas.map((d, i) => (motivos[i] ? `≈ ${d.texto.replace(/ \| web .*/, '')} — ${motivos[i]}` : d.texto));
				resultado.push({
					ordem, filial: o.f, referencia: o.r, faturada: o.d, status: difs.some((d) => !d.startsWith('≈')) ? 'diferente' : (difs.length ? 'igual (ressalvas ≈)' : 'igual'), difs,
					qtd: `mvto ${desktop.movimentos.length}/${web.movimentos.length}, ligações ${desktop.ligacoes.length}/${web.ligacoes.length}, títulos ${desktop.titulos.length}/${web.titulos.length}`,
					avisos: r.avisos,
				});
			} catch (erro) {
				resultado.push({ ordem, status: 'erro', difs: [String(erro.message || erro)] });
			} finally {
				await principal.query('ROLLBACK TO SAVEPOINT conferencia', { transaction: t });
			}
		}
	} finally {
		await t.rollback();
	}
	const depois = await contagens(null);

	for (const r of resultado) {
		console.log(`\nOrdem ${r.ordem} (filial ${r.filial}, ref. ${r.referencia}, faturada em ${r.faturada}): ${r.status.toUpperCase()}${r.qtd ? ` — ${r.qtd}` : ''}`);
		for (const d of r.difs) console.log(`   - ${d}`);
		for (const a of r.avisos || []) console.log(`   aviso: ${a.replace(/\d{3}\.\d{3}\.\d{3}-\d{2}|\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}/g, '***')}`);
	}
	const iguais = resultado.filter((r) => r.status.startsWith('igual')).length;
	console.log(`\nResumo: ${iguais} igual(is), ${resultado.length - iguais} com diferença/erro, de ${resultado.length}.`);
	const mudou = Object.keys(antes).filter((k) => String(antes[k]) !== String(depois[k]));
	console.log(`Base depois do ROLLBACK: ${mudou.length ? `MUDOU (${mudou.join(', ')})` : 'igual ao início (mvto_locacoes, locacao_ct_receb, ct_receb, contratos, log, situações e ligações)'}.`);
	console.log(`  antes:  ${JSON.stringify(antes)}\n  depois: ${JSON.stringify(depois)}`);
	process.exit(mudou.length ? 2 : 0);
}).catch((erro) => {
	console.error(erro);
	process.exit(1);
});
