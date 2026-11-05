// Invariantes da baixa de recebimentos conferidos direto no banco (independentes do código da API): saldos de crédito,
// de conta e de caixa recalculados a partir dos lançamentos, vínculos sem órfãos, títulos coerentes e, por COD_BAIXA,
// o dinheiro das formas fechando com o valor pago dos títulos. E a "foto" das tabelas da baixa, para conferir que
// baixar + estornar devolve o banco ao estado anterior.
//
//   const erros = await invariantes();            // [] quando tudo confere; senão, uma frase por problema
//   const antes = await foto(); ...; const dif = comparar(antes, await foto());
const { conectar, T } = require('./banco/conexao');

const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const difere = (a, b) => Math.abs(r2(a) - r2(b)) > 0.005;

async function comConexao(rotina) {
	const con = await conectar();
	try { return await rotina(con); } finally { await con.end(); }
}
const q = async (con, sql, valores) => (await con.query(sql, valores))[0];

/** Lista de violações (vazia quando o banco está coerente). */
async function invariantes() {
	return comConexao(async (con) => {
		const erros = [];
		const F = (t) => T('financeiro', t);

		// 1. Crédito do cliente: cad_clie.CREDITO = soma de cred_clie (C − D); liberado nunca negativo
		for (const l of await q(con, `SELECT C.CODIGO, C.CREDITO, C.CRED_LIBERADO, IFNULL((SELECT SUM(IF(CREDITO_DEBITO = 'C', VALOR, -VALOR)) FROM ${F('cred_clie')} X WHERE X.CLIENTE = C.CODIGO), 0) soma
			FROM ${T('publico', 'cad_clie')} C`)) {
			if (difere(l.CREDITO, l.soma)) erros.push(`Cliente ${l.CODIGO}: CREDITO ${l.CREDITO} ≠ soma de cred_clie ${r2(l.soma)}`);
			if (Number(l.CRED_LIBERADO) < 0) erros.push(`Cliente ${l.CODIGO}: CRED_LIBERADO negativo (${l.CRED_LIBERADO})`);
			if (Number(l.CREDITO) < -0.005) erros.push(`Cliente ${l.CODIGO}: saldo de crédito negativo (${l.CREDITO})`);
		}

		// 2. Conta movimento: SALDO_SISTEMA = soma de mv_conta; SALDO_CONCILIADO = soma dos conciliados
		for (const l of await q(con, `SELECT M.CODIGO, M.SALDO_SISTEMA, M.SALDO_CONCILIADO,
				IFNULL((SELECT SUM(IF(CREDITO_DEBITO = 'C', VALOR, -VALOR)) FROM ${F('mv_conta')} X WHERE X.CONTA = M.CODIGO), 0) s,
				IFNULL((SELECT SUM(IF(CREDITO_DEBITO = 'C', VALOR, -VALOR)) FROM ${F('mv_conta')} X WHERE X.CONTA = M.CODIGO AND X.CONCILIADO = 'S'), 0) c
			FROM ${F('ct_mvto')} M`)) {
			if (difere(l.SALDO_SISTEMA, l.s)) erros.push(`Conta ${l.CODIGO}: SALDO_SISTEMA ${l.SALDO_SISTEMA} ≠ soma de mv_conta ${r2(l.s)}`);
			if (difere(l.SALDO_CONCILIADO, l.c)) erros.push(`Conta ${l.CODIGO}: SALDO_CONCILIADO ${l.SALDO_CONCILIADO} ≠ soma dos conciliados ${r2(l.c)}`);
		}

		// 3. Sessões de caixa: SALDO_* gravados = saldos recalculados dos lançamentos da sessão
		for (const s of await q(con, `SELECT * FROM ${F('mov_caixa')}`)) {
			const [x] = await q(con, `SELECT
				IFNULL(SUM(IF(TIPO_RECEBIMENTO IN ('D', 'S'), IF(CREDITO_DEBITO = 'C', VALOR, -VALOR), 0)), 0) dinheiro,
				IFNULL(SUM(IF(TIPO_RECEBIMENTO = 'T' AND CODIGO NOT IN (SELECT MVTO_CAIXA FROM ${F('caixas_mvtos')} WHERE PAGAR_RECEB = 'R'), IF(CREDITO_DEBITO = 'C', VALOR, -VALOR), 0)), 0) transf,
				IFNULL(SUM(IF(TIPO_RECEBIMENTO = 'T' AND CODIGO IN (SELECT MVTO_CAIXA FROM ${F('caixas_mvtos')} WHERE PAGAR_RECEB = 'R'), IF(CREDITO_DEBITO = 'C', VALOR, -VALOR), 0)), 0) credito,
				IFNULL(SUM(IF(TIPO_RECEBIMENTO = 'X', IF(CREDITO_DEBITO = 'C', VALOR, -VALOR), 0)), 0) pix,
				IFNULL(SUM(IF(TIPO_RECEBIMENTO = 'C', IF(CREDITO_DEBITO = 'C', VALOR, -VALOR), 0)), 0) cartao
				FROM ${F('mv_caixa')} WHERE COD_MOVCAIXA = ?`, [s.CODIGO]);
			const [ch] = await q(con, `SELECT IFNULL(SUM(VALOR), 0) v FROM ${F('cheques')} WHERE COD_CAIXA = ?`, [s.CODIGO]);
			const esperado = { SALDO_DINHEIRO: r2(Number(x.dinheiro) + Number(x.transf)), SALDO_PIX: r2(x.pix), SALDO_CARTAO: r2(x.cartao), SALDO_CREDITO: r2(x.credito), SALDO_CHEQUE: r2(ch.v) };
			for (const [col, v] of Object.entries(esperado)) {
				if (difere(s[col], v)) erros.push(`Caixa ${s.CODIGO} (${s.STATUS}): ${col} gravado ${s[col]} ≠ recalculado ${v}`);
			}
		}

		// 4. Vínculos sem o registro de origem (órfãos)
		const orfaos = [
			['caixas_mvtos', 'MVTO_CAIXA', 'mv_caixa'], ['contas_mvtos', 'MVTO_CONTA', 'mv_conta'], ['contas_cartoes', 'CARTAO', 'cartao_mvtos'],
			['contas_cred', 'CREDITO', 'cred_clie'], ['caixas_cred', 'CREDITO', 'cred_clie'],
		];
		for (const [v, col, origem] of orfaos) {
			for (const l of await q(con, `SELECT V.CODIGO, V.${col} ref FROM ${F(v)} V LEFT JOIN ${F(origem)} O ON O.CODIGO = V.${col} WHERE O.CODIGO IS NULL`)) {
				erros.push(`${v} ${l.CODIGO}: aponta para ${origem} ${l.ref}, que não existe`);
			}
		}
		for (const l of await q(con, `SELECT V.CODIGO, V.CHEQ_EMIT_RECEB ref FROM ${F('contas_cheques')} V LEFT JOIN ${F('cheques')} O ON O.CODIGO = V.CHEQ_EMIT_RECEB WHERE V.EMIT_RECEB = 'R' AND O.CODIGO IS NULL`)) {
			erros.push(`contas_cheques ${l.CODIGO}: aponta para o cheque ${l.ref}, que não existe`);
		}
		for (const [v, col] of [['caixas_mvtos', 'CT_PAGAR_RECEB'], ['contas_mvtos', 'CT_PAGAR_RECEB'], ['contas_cheques', 'CT_PAGAR_RECEB'], ['contas_cred', 'CT_PAGAR_RECEB'], ['caixas_cred', 'CT_PAGAR_RECEB']]) {
			for (const l of await q(con, `SELECT V.CODIGO, V.${col} ref FROM ${F(v)} V LEFT JOIN ${F('ct_receb')} R ON R.CODIGO = V.${col} WHERE V.PAGAR_RECEB = 'R' AND R.CODIGO IS NULL`)) {
				erros.push(`${v} ${l.CODIGO}: aponta para o título a receber ${l.ref}, que não existe`);
			}
		}

		// 5. Lançamentos da baixa sem vínculo com título
		for (const l of await q(con, `SELECT M.CODIGO, M.TIPO_RECEBIMENTO t FROM ${F('mv_caixa')} M WHERE (M.TIPO_RECEBIMENTO IN ('D', 'X', 'R', 'C', 'S') OR (M.TIPO_RECEBIMENTO = 'T' AND M.HISTORICO LIKE 'Crédito%'))
			AND NOT EXISTS (SELECT 1 FROM ${F('caixas_mvtos')} X WHERE X.MVTO_CAIXA = M.CODIGO)`)) erros.push(`mv_caixa ${l.CODIGO} (${l.t}) sem vínculo em caixas_mvtos`);
		for (const l of await q(con, `SELECT M.CODIGO FROM ${F('mv_conta')} M WHERE M.HISTORICO NOT LIKE '%Transfer%' AND M.HISTORICO NOT LIKE 'Encerramento%' AND M.HISTORICO NOT LIKE '%Reabertura%'
			AND NOT EXISTS (SELECT 1 FROM ${F('contas_mvtos')} X WHERE X.MVTO_CONTA = M.CODIGO)`)) erros.push(`mv_conta ${l.CODIGO} sem vínculo em contas_mvtos`);
		for (const l of await q(con, `SELECT M.CODIGO FROM ${F('mv_conta')} M WHERE M.HISTORICO LIKE 'PIX Transfer%' AND NOT EXISTS (SELECT 1 FROM ${F('contas_mvtos')} X WHERE X.MVTO_CONTA = M.CODIGO)`)) {
			erros.push(`mv_conta ${l.CODIGO} (Pix) sem vínculo em contas_mvtos`);
		}
		for (const l of await q(con, `SELECT C.CODIGO FROM ${F('cheques')} C WHERE NOT EXISTS (SELECT 1 FROM ${F('contas_cheques')} X WHERE X.CHEQ_EMIT_RECEB = C.CODIGO AND X.EMIT_RECEB = 'R')`)) erros.push(`cheque ${l.CODIGO} sem vínculo em contas_cheques`);
		for (const l of await q(con, `SELECT C.CODIGO FROM ${F('cartao_mvtos')} C WHERE NOT EXISTS (SELECT 1 FROM ${F('contas_cartoes')} X WHERE X.CARTAO = C.CODIGO)`)) erros.push(`cartao_mvtos ${l.CODIGO} sem vínculo em contas_cartoes`);
		for (const l of await q(con, `SELECT C.CODIGO FROM ${F('cred_clie')} C WHERE CONVERT(C.HISTORICO USING latin1) NOT LIKE 'Saldo inicial%' AND CONVERT(C.HISTORICO USING latin1) NOT LIKE 'Cr%dito gerado pela baixa%'
			AND CONVERT(C.HISTORICO USING latin1) NOT LIKE 'Estorno de cr%dito%'
			AND NOT EXISTS (SELECT 1 FROM ${F('contas_cred')} X WHERE X.CREDITO = C.CODIGO) AND NOT EXISTS (SELECT 1 FROM ${F('caixas_cred')} X WHERE X.CREDITO = C.CODIGO)`)) {
			erros.push(`cred_clie ${l.CODIGO} sem vínculo em contas_cred/caixas_cred`);
		}

		// 6. Títulos: baixado ⇔ valor pago e data; valor pago = valor − desconto + juros + multa + acréscimo (fora os originadores
		//    de agrupamento, que seguem a proporção do desktop); em aberto sem caixa nem vínculos; COD_CAIXA de sessão existente
		const vinc = (tab) => `EXISTS (SELECT 1 FROM ${F(tab)} X WHERE X.CT_PAGAR_RECEB = R.CODIGO AND X.PAGAR_RECEB = 'R')`;
		for (const l of await q(con, `SELECT R.*, ${vinc('caixas_mvtos')} vcx, ${vinc('contas_mvtos')} vct, ${vinc('contas_cheques')} vch, ${vinc('contas_cred')} vcr, ${vinc('caixas_cred')} vcc,
				EXISTS (SELECT 1 FROM ${F('contas_cartoes')} X WHERE X.CT_RECEB = R.CODIGO) vca, EXISTS (SELECT 1 FROM ${F('mov_caixa')} S WHERE S.CODIGO = R.COD_CAIXA) sessao
			FROM ${F('ct_receb')} R`)) {
			const pago = Number(l.VALOR_PAGO) > 0;
			const data = String(l.DATA_PGTO || '') > '1900-01-01';
			const id = `Título ${l.CODIGO} (${String(l.DOCUMENTO).trim()})`;
			if (pago !== data) erros.push(`${id}: VALOR_PAGO ${l.VALOR_PAGO} e DATA_PGTO ${l.DATA_PGTO} incoerentes`);
			if (pago && !(Number(l.AGRUP_DESTINO) > 0)) {
				const devido = r2(Number(l.VALOR) - Number(l.DESCONTO) + Number(l.JUROS) + Number(l.VALOR_MULTA) + Number(l.ACRESCIMO));
				if (difere(l.VALOR_PAGO, devido)) erros.push(`${id}: VALOR_PAGO ${l.VALOR_PAGO} ≠ VALOR − DESCONTO + JUROS + MULTA + ACRÉSCIMO (${devido})`);
			}
			if (!pago && !data) {
				if (Number(l.COD_CAIXA) > 0) erros.push(`${id}: em aberto com COD_CAIXA ${l.COD_CAIXA}`);
				const restos = ['vcx', 'vct', 'vch', 'vcr', 'vcc', 'vca'].filter((k) => Number(l[k]));
				if (restos.length) erros.push(`${id}: em aberto com vínculos de baixa (${restos.join(', ')})`);
			}
			if (Number(l.COD_CAIXA) > 0 && !Number(l.sessao)) erros.push(`${id}: COD_CAIXA ${l.COD_CAIXA} de sessão inexistente`);
			if (Number(l.COD_CAIXA) > 0 && pago && !Number(l.vcx)) erros.push(`${id}: baixado no caixa ${l.COD_CAIXA} sem vínculo em caixas_mvtos`);
		}

		// 7. Por COD_BAIXA: um título só numa baixa; o dinheiro das formas fecha com o valor pago dos títulos
		const tabelasBaixa = ['caixas_mvtos', 'contas_mvtos', 'contas_cheques', 'contas_cred', 'caixas_cred'];
		const uniao = tabelasBaixa.map((t) => `SELECT CT_PAGAR_RECEB t, COD_BAIXA c FROM ${F(t)} WHERE PAGAR_RECEB = 'R' AND COD_BAIXA > 0`).join(' UNION ');
		for (const l of await q(con, `SELECT t, COUNT(DISTINCT c) n, GROUP_CONCAT(DISTINCT c) cods FROM (${uniao}) u GROUP BY t HAVING n > 1`)) {
			erros.push(`Título ${l.t} ligado a mais de um COD_BAIXA (${l.cods})`);
		}
		for (const { c: cod } of await q(con, `SELECT DISTINCT c FROM (${uniao}) u`)) {
			const titulos = await q(con, `SELECT R.CODIGO, R.VALOR_PAGO, R.AGRUP_DESTINO, IFNULL(TR.MOVIMENTO_CONTA, 'S') mov FROM ${F('ct_receb')} R LEFT JOIN ${F('tip_rece')} TR ON TR.CODIGO = R.TIPO_RECEBIMENTO
				WHERE R.CODIGO IN (SELECT t FROM (${uniao}) u WHERE c = ?)`, [cod]);
			const principais = titulos.filter((x) => !(Number(x.AGRUP_DESTINO) > 0));
			const lista = principais.map((x) => x.CODIGO);
			if (!lista.length) continue;
			const pago = r2(principais.reduce((s, x) => s + Number(x.VALOR_PAGO), 0));
			const [cx] = await q(con, `SELECT COUNT(*) n,
				IFNULL(SUM(CASE WHEN TIPO_RECEBIMENTO IN ('D', 'X', 'R', 'C', 'S') THEN IF(CREDITO_DEBITO = 'C', VALOR, -VALOR) WHEN TIPO_RECEBIMENTO = 'T' THEN IF(CREDITO_DEBITO = 'C', -VALOR, VALOR) ELSE 0 END), 0) v,
				IFNULL(SUM(IF(TIPO_RECEBIMENTO = 'X', VALOR, 0)), 0) pix, IFNULL(SUM(IF(TIPO_RECEBIMENTO = 'C', VALOR, 0)), 0) cartao
				FROM ${F('mv_caixa')} WHERE CODIGO IN (SELECT MVTO_CAIXA FROM ${F('caixas_mvtos')} WHERE COD_BAIXA = ? AND PAGAR_RECEB = 'R')`, [cod]);
			const [ct] = await q(con, `SELECT IFNULL(SUM(IF(CREDITO_DEBITO = 'C', VALOR, -VALOR)), 0) v FROM ${F('mv_conta')} WHERE CODIGO IN (SELECT MVTO_CONTA FROM ${F('contas_mvtos')} WHERE COD_BAIXA = ? AND PAGAR_RECEB = 'R')`, [cod]);
			const [ch] = await q(con, `SELECT IFNULL(SUM(VALOR), 0) v FROM ${F('cheques')} WHERE CODIGO IN (SELECT CHEQ_EMIT_RECEB FROM ${F('contas_cheques')} WHERE COD_BAIXA = ? AND PAGAR_RECEB = 'R' AND EMIT_RECEB = 'R')`, [cod]);
			const [ca] = await q(con, `SELECT IFNULL(SUM(VALOR_BRUTO), 0) v FROM ${F('cartao_mvtos')} WHERE CODIGO IN (SELECT CARTAO FROM ${F('contas_cartoes')} WHERE CT_RECEB IN (?))`, [lista]);
			const [cr] = await q(con, `SELECT IFNULL(SUM(IF(CREDITO_DEBITO = 'D', VALOR, -VALOR)), 0) v FROM ${F('cred_clie')} WHERE CODIGO IN
				(SELECT CREDITO FROM ${F('contas_cred')} WHERE COD_BAIXA = ? AND PAGAR_RECEB = 'R' UNION SELECT CREDITO FROM ${F('caixas_cred')} WHERE COD_BAIXA = ? AND PAGAR_RECEB = 'R')`, [cod, cod]);
			if (Number(cx.n) > 0) {
				if (difere(cx.v, pago)) erros.push(`COD_BAIXA ${cod} (caixa): lançamentos de caixa somam ${r2(cx.v)} e os títulos ${lista.join(', ')} têm ${pago} pagos`);
				if (difere(cx.pix, ct.v)) erros.push(`COD_BAIXA ${cod}: Pix no caixa ${r2(cx.pix)} ≠ Pix na conta ${r2(ct.v)}`);
				if (difere(cx.cartao, ca.v)) erros.push(`COD_BAIXA ${cod}: cartão no caixa ${r2(cx.cartao)} ≠ recebíveis ${r2(ca.v)}`);
			} else if (!principais.some((x) => x.mov === 'N')) {
				const formas = r2(Number(ct.v) + Number(ch.v) + Number(ca.v) + Number(cr.v));
				if (difere(formas, pago)) erros.push(`COD_BAIXA ${cod} (conta): conta ${r2(ct.v)} + cheques ${r2(ch.v)} + cartões ${r2(ca.v)} + crédito ${r2(cr.v)} = ${formas} ≠ pago ${pago} (títulos ${lista.join(', ')})`);
			}
		}
		// 8. Agrupamento/desmembramento: em cada grupo, a soma do VALOR dos originadores (AGRUP_DESTINO = grupo) é a soma do
		//    VALOR dos títulos gerados (AGRUP_ORIGEM = grupo), antes e depois da baixa, da parcial e do estorno (grupo com
		//    título gerado reagrupado de novo fica de fora: o valor dele foi para o outro grupo)
		for (const l of await q(con, `SELECT G.AGRUP_ORIGEM g, SUM(G.VALOR) gerados, MAX(G.AGRUP_DESTINO) reagrupado,
				IFNULL((SELECT SUM(O.VALOR) FROM ${F('ct_receb')} O WHERE O.AGRUP_DESTINO = G.AGRUP_ORIGEM), 0) originadores
			FROM ${F('ct_receb')} G WHERE G.AGRUP_ORIGEM > 0 GROUP BY G.AGRUP_ORIGEM`)) {
			if (Number(l.reagrupado) > 0) continue;
			if (difere(l.gerados, l.originadores)) erros.push(`Grupo ${l.g}: originadores somam ${r2(l.originadores)} e os títulos gerados ${r2(l.gerados)}`);
		}
		return erros;
	});
}

// ------------------------------------------------------------------------------------------- foto (antes × depois)

// Tabelas que a baixa e o estorno gravam. Com `chave`, a linha é identificada por ela (registros que já existiam);
// sem chave, a tabela é comparada como um conjunto de linhas sem o código automático (registros que a baixa cria e o
// estorno apaga). Colunas de log/sincronização não entram.
const FOTO = [
	{ banco: 'financeiro', tabela: 'ct_receb', chave: 'CODIGO' },
	{ banco: 'financeiro', tabela: 'ct_mvto', chave: 'CODIGO' },
	{ banco: 'financeiro', tabela: 'mov_caixa', chave: 'CODIGO' },
	{ banco: 'publico', tabela: 'cad_clie', chave: 'CODIGO' },
	...['mv_caixa', 'mv_conta', 'caixas_mvtos', 'contas_mvtos', 'cheques', 'contas_cheques', 'cartao_mvtos', 'contas_cartoes', 'cred_clie', 'contas_cred', 'caixas_cred']
		.map((tabela) => ({ banco: 'financeiro', tabela })),
	{ banco: 'principal', tabela: 'comis_pgto' },
	{ banco: 'principal', tabela: 'pendencias_integracao' },
];
const IGNORAR = ['SINCRONIZADO'];

async function foto() {
	return comConexao(async (con) => {
		const r = {};
		for (const f of FOTO) {
			const linhas = await q(con, `SELECT * FROM ${T(f.banco, f.tabela)}`);
			const limpa = (l) => Object.fromEntries(Object.entries(l).filter(([k]) => !IGNORAR.includes(k) && (f.chave || !['CODIGO', 'ID'].includes(k.toUpperCase()))).map(([k, v]) => [k, Buffer.isBuffer(v) ? v.toString('latin1') : v]));
			r[f.tabela] = f.chave ? new Map(linhas.map((l) => [String(l[f.chave]), limpa(l)])) : linhas.map((l) => JSON.stringify(limpa(l))).sort();
		}
		return r;
	});
}

/**
 * Diferenças entre duas fotos: [{ tabela, chave?, coluna?, de, para, tipo: 'alterado'|'incluido'|'excluido' }].
 * `tolerar(d)` devolve true para as diferenças esperadas (documentadas no teste).
 */
function comparar(antes, depois, { tolerar = () => false } = {}) {
	const dif = [];
	for (const f of FOTO) {
		const a = antes[f.tabela];
		const d = depois[f.tabela];
		if (f.chave) {
			for (const [k, la] of a) {
				const ld = d.get(k);
				if (!ld) { dif.push({ tabela: f.tabela, chave: k, tipo: 'excluido' }); continue; }
				for (const col of Object.keys(la)) {
					if (String(la[col]) !== String(ld[col])) dif.push({ tabela: f.tabela, chave: k, coluna: col, de: la[col], para: ld[col], tipo: 'alterado' });
				}
			}
			for (const [k, ld] of d) if (!a.has(k)) dif.push({ tabela: f.tabela, chave: k, tipo: 'incluido', linha: ld });
		} else {
			const contar = (lista) => lista.reduce((m, x) => m.set(x, (m.get(x) || 0) + 1), new Map());
			const ca = contar(a);
			const cd = contar(d);
			for (const [x, n] of cd) for (let i = 0; i < n - (ca.get(x) || 0); i++) dif.push({ tabela: f.tabela, tipo: 'incluido', linha: JSON.parse(x) });
			for (const [x, n] of ca) for (let i = 0; i < n - (cd.get(x) || 0); i++) dif.push({ tabela: f.tabela, tipo: 'excluido', linha: JSON.parse(x) });
		}
	}
	return dif.filter((x) => !tolerar(x));
}

const descrever = (dif) => dif.map((d) => (d.tipo === 'alterado' ? `${d.tabela}[${d.chave}].${d.coluna}: ${d.de} → ${d.para}` : `${d.tabela}${d.chave ? `[${d.chave}]` : ''}: linha ${d.tipo} ${JSON.stringify(d.linha || '').slice(0, 200)}`));

/** Linhas de uma consulta (atalho para os testes). */
const ler = (sql, valores) => comConexao((con) => q(con, sql, valores));

module.exports = { invariantes, foto, comparar, descrever, ler, r2, FOTO };
