const b = require('../baixa/banco');
const ofx = require('../conciliacao/ofx');
const c = require('./comum');
const compras = require('./compras');
const faturas = require('./faturas');

/*
 * Conferência da fatura pelo arquivo do banco (OFX — inclusive o de cartão, CCSTMTRS — ou CSV). Cada linha do arquivo
 * vira um valor com sinal: positivo = compra/débito (anuidade, tarifa, IOF, juros), negativo = crédito/estorno. O
 * pagamento da fatura anterior que vem no arquivo é ignorado sozinho (texto "pagamento" com valor negativo).
 *
 * Cruzamento (refeito a cada consulta, sem gravar): mesma quantia (centavo a centavo) e data até 3 dias de diferença;
 * parcela de compra parcelada (2ª em diante) casa pelo valor com qualquer data (o banco mostra a data da compra
 * original). No empate vence a menor diferença de data e depois a descrição mais parecida. Resultado: conferidas, só no
 * arquivo e só no sistema. O que veio só no arquivo pode ser lançado direto: compra (à vista, na fatura), encargo,
 * tarifa/anuidade ou estorno/crédito; ou ignorado.
 */

const DIAS = 3;
const r2 = c.r2;
const n = c.n;

const semAcento = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase();
const palavras = (t) => new Set(semAcento(t).split(/[^A-Z0-9]+/).filter((p) => p.length >= 3));
function parecida(a, b2) {
	const x = palavras(a);
	const y = palavras(b2);
	if (!x.size || !y.size) return 0;
	let comuns = 0;
	x.forEach((p) => { if (y.has(p)) comuns++; });
	return comuns / Math.max(x.size, y.size);
}
const dias = (a, b2) => Math.abs(Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b2}T00:00:00Z`)) / 86400000));

// ---------- leitura do arquivo ----------

/** Data dd/mm/aaaa, dd/mm/aa ou aaaa-mm-dd. */
function dataCsv(v) {
	const t = String(v || '').trim();
	let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(t);
	if (m) return b.dataValida(`${m[1]}-${m[2]}-${m[3]}`);
	m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/.exec(t);
	if (m) {
		const ano = m[3].length === 2 ? `20${m[3]}` : m[3];
		return b.dataValida(`${ano}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`);
	}
	return '';
}

function separarCsv(linha, sep) {
	const campos = [];
	let atual = '';
	let aspas = false;
	for (let i = 0; i < linha.length; i++) {
		const ch = linha[i];
		if (ch === '"') { if (aspas && linha[i + 1] === '"') { atual += '"'; i++; } else aspas = !aspas; } else if (ch === sep && !aspas) { campos.push(atual); atual = ''; } else atual += ch;
	}
	campos.push(atual);
	return campos.map((x) => x.trim());
}

/**
 * CSV da fatura: cabeçalho com data (data/date), descrição (descrição/lançamento/estabelecimento/histórico/title) e valor
 * (valor/amount/valor r$); separador ";" ou ","; decimal com vírgula ou ponto. Sem cabeçalho reconhecido: data, descrição e
 * valor nas três primeiras colunas. `inverter`: o banco manda as compras negativas.
 */
function lerCsv(conteudo, { inverter = false } = {}) {
	const linhas = String(conteudo || '').replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.trim());
	if (!linhas.length) throw new c.ErroCartao(422, 'O arquivo CSV está vazio.');
	const sep = (linhas[0].match(/;/g) || []).length >= (linhas[0].match(/,/g) || []).length ? ';' : ',';
	const cab = separarCsv(linhas[0], sep).map(semAcento);
	const acha = (re) => cab.findIndex((x) => re.test(x));
	let iData = acha(/^(DATA|DATE|DT)/);
	let iDesc = acha(/(DESCRI|LANCAMENTO|ESTABELECIMENTO|HISTORICO|TITLE|MEMO)/);
	let iValor = acha(/(VALOR|AMOUNT|VLR)/);
	let inicio = 1;
	if (iData < 0 || iValor < 0) { iData = 0; iDesc = 1; iValor = 2; inicio = 0; }
	if (iDesc < 0) iDesc = [0, 1, 2].find((x) => x !== iData && x !== iValor);
	const vistos = new Map();
	const transacoes = [];
	for (const l of linhas.slice(inicio)) {
		const campos = separarCsv(l, sep);
		const data = dataCsv(campos[iData]);
		let bruto = String(campos[iValor] || '').replace(/[R$\s]/g, '');
		if (!data || !bruto) continue;
		const valor = ofx.numero(bruto);
		if (Number.isNaN(valor) || !valor) continue;
		const descricao = String(campos[iDesc] || '').replace(/\s+/g, ' ').trim().slice(0, 255) || 'Lançamento da fatura';
		const v = r2(inverter ? -valor : valor);
		const base = `CSV|${data}|${v.toFixed(2)}|${semAcento(descricao).slice(0, 60)}`;
		const k = (vistos.get(base) || 0) + 1;
		vistos.set(base, k);
		transacoes.push({ chave: `${base}|${k}`.slice(0, 120), data, descricao, valor: v });
	}
	if (!transacoes.length) throw new c.ErroCartao(422, 'Nenhum lançamento reconhecido no CSV (esperado: data, descrição e valor).');
	return transacoes;
}

/** OFX: débito (compra) positivo, crédito negativo. */
function lerOfx(conteudo, { inverter = false } = {}) {
	let lido;
	try {
		lido = ofx.ler(conteudo);
	} catch (erro) {
		throw new c.ErroCartao(422, erro.message);
	}
	return lido.transacoes.map((x) => {
		const v = r2(x.tipo === 'D' ? x.valor : -x.valor);
		return { chave: `OFX|${x.chave}`.slice(0, 120), data: x.data, descricao: x.descricao, valor: inverter ? -v : v };
	});
}

/** Lê o arquivo (base64 ou texto) e devolve { formato, transacoes }. */
function lerArquivo({ nome = '', conteudo = '', base64 = true, inverter = false }) {
	const texto = base64 ? Buffer.from(String(conteudo).replace(/^data:[^,]*,/, ''), 'base64').toString('latin1') : String(conteudo);
	const ehOfx = /<OFX>/i.test(texto) || /\.ofx$/i.test(nome);
	return ehOfx ? { formato: 'OFX', transacoes: lerOfx(texto, { inverter }) } : { formato: 'CSV', transacoes: lerCsv(texto, { inverter }) };
}

const ehPagamento = (l) => l.valor < 0 && /PAGAMENTO|PAGTO|PGTO/.test(semAcento(l.descricao));

// ---------- cruzamento ----------

/** Cruza linhas do arquivo com os itens da fatura (sem banco). Devolve { pares, soArquivo, soSistema }. */
function cruzar(linhas, itens) {
	const livres = itens.filter((i) => i.valor !== 0).map((i) => ({ ...i }));
	const usados = new Set();
	const pares = [];
	const soArquivo = [];
	// Linhas já ligadas a um item (lançadas pela conferência) casam direto
	for (const l of linhas) {
		if (l.situacao === 'I') continue;
		if (n(l.item_id) > 0 && livres.some((i) => i.id === n(l.item_id) && !usados.has(i.id))) {
			usados.add(n(l.item_id));
			pares.push({ linha: l, item: livres.find((i) => i.id === n(l.item_id)) });
		}
	}
	for (const l of linhas) {
		if (l.situacao === 'I' || pares.some((p) => p.linha === l)) continue;
		let melhor = null;
		for (const i of livres) {
			if (usados.has(i.id) || Math.abs(r2(i.valor) - r2(l.valor)) > 0.004) continue;
			const d = dias(i.data, l.data);
			const parcelaPosterior = n(i.parcela) > 1;
			if (d > DIAS && !parcelaPosterior) continue;
			const nota = (parcelaPosterior ? 0 : 10 - d) + parecida(i.descricao, l.descricao) * 5;
			if (!melhor || nota > melhor.nota) melhor = { i, nota };
		}
		if (melhor) { usados.add(melhor.i.id); pares.push({ linha: l, item: melhor.i }); } else soArquivo.push(l);
	}
	const soSistema = livres.filter((i) => !usados.has(i.id));
	return { pares, soArquivo, soSistema };
}

// ---------- banco ----------

async function ultimaConferencia(t, faturaId) {
	const [cf] = await b.consultar(`SELECT ID AS id, ARQUIVO_NOME AS arquivo, FORMATO AS formato, TOTAL_ARQUIVO AS total, LINHAS AS linhas, USUARIO_ID AS usuario,
			DATE_FORMAT(CRIADO_EM, '%Y-%m-%d %H:%i') AS criado_em FROM ${c.T.conferencia()} WHERE FATURA_ID = :f ORDER BY ID DESC LIMIT 1`, { f: n(faturaId) }, t);
	return cf || null;
}

/** Situação da conferência da fatura (última importação). */
async function situacao(faturaId, { soPortadores = null } = {}) {
	const cf = await ultimaConferencia(null, faturaId);
	if (!cf) return { conferencia: null, pares: [], so_arquivo: [], so_sistema: [], ignoradas: [] };
	const linhas = await b.consultar(`SELECT ID AS id, CHAVE AS chave, DATE_FORMAT(DATA, '%Y-%m-%d') AS data, DESCRICAO AS descricao, VALOR AS valor, ITEM_ID AS item_id,
			SITUACAO AS situacao FROM ${c.T.linha()} WHERE CONFERENCIA_ID = :c ORDER BY DATA, ID`, { c: cf.id });
	const lista = linhas.map((l) => ({ ...l, valor: r2(l.valor) }));
	const itens = await faturas.itens(null, faturaId, { soPortadores });
	const r = cruzar(lista, itens);
	const soma = (xs) => r2(xs.reduce((s, x) => s + x.valor, 0));
	return {
		conferencia: { ...cf, total: r2(cf.total) },
		pares: r.pares.map((p) => ({ linha: p.linha, item: p.item })),
		so_arquivo: r.soArquivo, so_sistema: r.soSistema, ignoradas: lista.filter((l) => l.situacao === 'I'),
		resumo: {
			conferidas: r.pares.length, so_arquivo: r.soArquivo.length, so_sistema: r.soSistema.length,
			total_arquivo: soma(lista.filter((l) => l.situacao !== 'I')), total_sistema: soma(itens), diferenca: r2(soma(lista.filter((l) => l.situacao !== 'I')) - soma(itens)),
		},
	};
}

/** Importa o arquivo para a fatura (nova conferência). Devolve a situação. */
async function importar(faturaId, arquivo, { usuario = 0, soPortadores = null } = {}) {
	const lido = lerArquivo(arquivo);
	await b.emTransacao(null, async (t) => {
		const f = await c.lerFatura(t, faturaId, { travar: true });
		if (!f) throw new c.ErroCartao(404, 'Fatura não encontrada.');
		const total = r2(lido.transacoes.reduce((s, x) => s + x.valor, 0));
		const cf = await b.inserir(`INSERT INTO ${c.T.conferencia()} (FATURA_ID, ARQUIVO_NOME, FORMATO, TOTAL_ARQUIVO, LINHAS, USUARIO_ID, CRIADO_EM)
			VALUES (:f, :nome, :formato, :total, :linhas, :usuario, :agora)`, {
			f: n(faturaId), nome: String(arquivo.nome || '').slice(0, 120), formato: lido.formato, total, linhas: lido.transacoes.length, usuario: n(usuario) || null, agora: c.agoraTexto(),
		}, t);
		for (const x of lido.transacoes) {
			await b.executar(`INSERT IGNORE INTO ${c.T.linha()} (CONFERENCIA_ID, CHAVE, DATA, DESCRICAO, VALOR, SITUACAO) VALUES (:cf, :chave, :data, :descricao, :valor, :situacao)`,
				{ cf, chave: x.chave, data: x.data, descricao: x.descricao, valor: x.valor, situacao: ehPagamento(x) ? 'I' : 'P' }, t);
		}
	});
	return situacao(faturaId, { soPortadores });
}

/**
 * Lança na fatura o que veio só no arquivo. lancamentos: [{ linha, tipo: 'compra'|'encargo'|'tarifa'|'estorno', encargo?,
 * plano?, centro?, fornecedor?, portador?, descricao? }]. Compra entra à vista na própria fatura. Devolve a lista lançada.
 */
async function lancar(faturaId, lancamentos, { usuario = 0, visivel = async () => true } = {}) {
	const lista = Array.isArray(lancamentos) ? lancamentos : [];
	if (!lista.length) throw new c.ErroCartao(422, 'Escolha ao menos uma linha do arquivo para lançar.');
	const cf = await ultimaConferencia(null, faturaId);
	if (!cf) throw new c.ErroCartao(409, 'Importe o arquivo da fatura antes.');
	const f = await c.lerFatura(null, faturaId);
	const cartao = f ? await c.lerCartao(null, f.cartao) : null;
	if (!f || !(await visivel(cartao))) throw new c.ErroCartao(404, 'Fatura não encontrada.');
	if (f.situacao_gravada !== 'A') throw new c.ErroCartao(409, 'A fatura está fechada: reabra-a para lançar o que veio só no arquivo.');
	const feitos = [];
	const erros = [];
	for (const x of lista) {
		const [l] = await b.consultar(`SELECT ID AS id, DATE_FORMAT(DATA, '%Y-%m-%d') AS data, DESCRICAO AS descricao, VALOR AS valor, ITEM_ID AS item_id, SITUACAO AS situacao
			FROM ${c.T.linha()} WHERE ID = :id AND CONFERENCIA_ID = :cf`, { id: n(x.linha), cf: cf.id });
		if (!l) { erros.push(`Linha ${x.linha}: não encontrada na última conferência.`); continue; }
		if (n(l.item_id) > 0) { erros.push(`Linha ${x.linha}: já foi lançada.`); continue; }
		const valor = r2(l.valor);
		const descricao = String(x.descricao || l.descricao).slice(0, 120);
		try {
			let itemId;
			if (x.tipo === 'compra') {
				if (!(valor > 0)) throw new c.ErroCartao(422, 'linha de crédito: lance como estorno/crédito.');
				const r = await compras.lancar({
					cartao: cartao.id, portador: x.portador, data: l.data, fornecedor: x.fornecedor, descricao, valor, parcelas: 1, plano: x.plano || cartao.plano_compras,
					centro: x.centro || cartao.centro_custo, origem: 'A',
				}, { usuario });
				itemId = r.parcelas[0].item;
				if (r.parcelas[0].fatura !== f.id) erros.push(`Linha ${x.linha}: a compra entrou na fatura ${c.competenciaBr(r.parcelas[0].competencia)} (pela data).`);
			} else {
				const tipo = x.tipo === 'estorno' || valor < 0 ? 'estorno' : x.tipo;
				const r = await faturas.lancarAvulso(f.id, { tipo, encargo: x.encargo, valor: Math.abs(valor), data: l.data, descricao, plano: x.plano, centro: x.centro }, { usuario, origem: 'A' });
				itemId = r.item;
			}
			await b.executar(`UPDATE ${c.T.linha()} SET ITEM_ID = :item, SITUACAO = 'L' WHERE ID = :id`, { item: itemId, id: l.id });
			feitos.push({ linha: l.id, item: itemId, tipo: x.tipo, valor, descricao });
		} catch (erro) {
			if (erro instanceof c.ErroCartao) erros.push(`Linha ${x.linha}: ${erro.message}`);
			else throw erro;
		}
	}
	return { feitos, erros };
}

/** Marca (ou desmarca) linhas do arquivo como ignoradas. */
async function ignorar(faturaId, linhas, ignorarLinhas = true) {
	const cf = await ultimaConferencia(null, faturaId);
	if (!cf) throw new c.ErroCartao(409, 'Importe o arquivo da fatura antes.');
	const lista = (Array.isArray(linhas) ? linhas : []).map(Number).filter((x) => x > 0);
	if (!lista.length) throw new c.ErroCartao(422, 'Escolha ao menos uma linha.');
	await b.executar(`UPDATE ${c.T.linha()} SET SITUACAO = :s WHERE CONFERENCIA_ID = :cf AND ID IN (:lista) AND ITEM_ID IS NULL`, { s: ignorarLinhas ? 'I' : 'P', cf: cf.id, lista });
	return { linhas: lista.length };
}

module.exports = { lerArquivo, lerCsv, lerOfx, cruzar, situacao, importar, lancar, ignorar, ehPagamento };
