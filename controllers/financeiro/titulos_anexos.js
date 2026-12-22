const db_principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const b = require('../../services/financeiro/baixa/banco');
const anexos = require('../../services/vendas/anexos_venda');
const { PERMISSOES, aviso } = require('../../services/financeiro/titulo_situacoes');
const receber = require('./contas_receber');
const pagar = require('./contas_pagar');
const pagarAcoes = require('./contas_pagar_acoes');

/*
 * Anexos dos títulos ("Anexos" do menu da consulta do desktop), nas tabelas dele: principal.anexo com
 * anexo_conta_receber (102.26) ou anexo_conta_pagar (115.17). Os de Pagamentos já aparecem na aprovação por alçada do app.
 *
 *   GET    /contas_receber|contas_pagar/:id/anexos            lista (sem o conteúdo)
 *   POST   /contas_receber|contas_pagar/:id/anexos            inclui { arquivos: [{ nome, descricao?, conteudo (base64) }] }
 *   GET    /contas_receber|contas_pagar/:id/anexos/:anexo     o arquivo (?baixar=1 para download)
 *   DELETE /contas_receber|contas_pagar/:id/anexos/:anexo     remove
 *
 * Tipos de arquivo e limites: os mesmos dos anexos de vendas (services/vendas/anexos_venda.js).
 */

const LADO = {
	R: { tabela: 'anexo_conta_receber', coluna: 'CONTA_RECEBER_ID', permissao: PERMISSOES.anexosReceber, titulo: receber.tituloDaRota, log: () => receber.LOG },
	P: { tabela: 'anexo_conta_pagar', coluna: 'CONTA_PAGAR_ID', permissao: PERMISSOES.anexosPagar, titulo: pagarAcoes.tituloDaRota, log: () => pagar._cadastro.LOG },
};
const pode = async (req, codigo) => helper.ehSupervisor(req.supervisor) || !!req.restrito || !!(await helper.verificarPermissao(codigo, req.userId));
const tamanho = (v) => (v >= 1048576 ? `${(v / 1048576).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} MB` : `${Math.max(1, Math.round(v / 1024))} KB`);
const nomes = (lista) => lista.map((a) => a.descricao).join(', ') || '(nenhum)';

/** Título da rota com a permissão conferida (null com a resposta já enviada). */
async function abrirTitulo(req, res, lado) {
	if (!(await pode(req, lado.permissao.codigo))) {
		res.status(403).json({ message: aviso(lado.permissao), permissao: lado.permissao.codigo });
		return null;
	}
	const t = await lado.titulo(req, res);
	return t ? { codigo: Number(t.codigo ?? t.CODIGO), documento: String(t.documento ?? t.DOCUMENTO ?? '').trim() } : null;
}

async function listar(lado, codigo, transaction = null) {
	const linhas = await b.consultar(`SELECT a.ID id, TRIM(a.DESCRICAO) descricao, TRIM(a.TIPO_ARQUIVO) tipo, LENGTH(a.ARQUIVO) tamanho,
			IF(a.DATA_CADASTRO > '1900-01-01', DATE_FORMAT(a.DATA_CADASTRO, '%Y-%m-%d'), NULL) data_cadastro
		FROM ${b.PRI()}.${lado.tabela} v JOIN ${b.PRI()}.anexo a ON a.ID = v.ANEXO_ID WHERE v.${lado.coluna} = :codigo ORDER BY a.ID`, { codigo }, transaction);
	return linhas.map((l) => ({
		id: Number(l.id), descricao: l.descricao || `Anexo ${l.id}`, tipo: l.tipo || '', tamanho: Number(l.tamanho) || 0,
		data_cadastro: l.data_cadastro, nome_arquivo: anexos.nomeArquivo(l.descricao || `anexo-${l.id}`, l.tipo),
	}));
}

const registrar = (req, lado, t, antes, depois, descricao) => auditoria.registrar(req, {
	tabela: lado.log().tabela, entidade: lado.log().entidade, registroId: t.codigo, acao: 'A', rotulos: { ...lado.log().rotulos, anexos: 'Anexos' },
	antes: { anexos: nomes(antes) }, depois: { anexos: nomes(depois) }, descricao: `doc. ${t.documento} - ${descricao}`.slice(0, 250),
});

const rota = (tipo, mensagem, rotina) => async (req, res) => {
	try {
		const lado = LADO[tipo];
		const t = await abrirTitulo(req, res, lado);
		if (t) await rotina(req, res, lado, t);
	} catch (erro) {
		console.error('Anexos do título:', erro);
		if (res.headersSent) return;
		const pacote = /max_allowed_packet|packet bigger/i.test(String((erro && (erro.message || (erro.parent && erro.parent.message))) || ''));
		res.status(pacote ? 413 : 500).json({ message: pacote ? 'O arquivo é maior do que o banco de dados aceita. Envie um arquivo menor (ou um de cada vez).' : mensagem });
	}
};

async function incluir(req, res, lado, t) {
	const atuais = await listar(lado, t.codigo);
	const lidos = anexos.lerArquivos((req.body || {}).arquivos, { existentes: atuais.length, maxBytes: anexos.tamanhoMaximo(await anexos.maxPacote()) });
	if (lidos.erros.length) return res.status(422).json({ message: lidos.erros.join(' '), erros: lidos.erros });
	const hoje = b.agora().data;
	await db_principal.transaction(async (transaction) => {
		for (const a of lidos.arquivos) {
			const id = await b.inserir(`INSERT INTO ${b.PRI()}.anexo (DESCRICAO, TIPO_ARQUIVO, ARQUIVO, DATA_CADASTRO, DATA_ALTERACAO) VALUES (:descricao, :tipo, :arquivo, :hoje, :hoje)`,
				{ descricao: a.descricao, tipo: a.tipo, arquivo: a.conteudo, hoje }, transaction);
			await b.inserir(`INSERT INTO ${b.PRI()}.${lado.tabela} (${lado.coluna}, ANEXO_ID) VALUES (:titulo, :anexo)`, { titulo: t.codigo, anexo: id }, transaction);
		}
	});
	const lista = await listar(lado, t.codigo);
	await registrar(req, lado, t, atuais, lista, `anexo incluído (${lidos.arquivos.map((a) => `${a.descricao}${a.tipo.toLowerCase()}, ${tamanho(a.tamanho)}`).join('; ')})`);
	res.status(201).json({ message: lidos.arquivos.length === 1 ? `Anexo "${lidos.arquivos[0].descricao}" incluído.` : `${lidos.arquivos.length} anexos incluídos.`, data: lista });
}

async function abrir(req, res, lado, t) {
	const id = Number(req.params.anexo) || 0;
	const [a] = await b.consultar(`SELECT a.ARQUIVO arquivo, TRIM(a.DESCRICAO) descricao, TRIM(a.TIPO_ARQUIVO) tipo FROM ${b.PRI()}.anexo a
		JOIN ${b.PRI()}.${lado.tabela} v ON v.ANEXO_ID = a.ID AND v.${lado.coluna} = :titulo WHERE a.ID = :id LIMIT 1`, { titulo: t.codigo, id });
	if (!a || !a.arquivo) return res.status(404).json({ message: 'Anexo não encontrado neste título.' });
	const buf = Buffer.isBuffer(a.arquivo) ? a.arquivo : Buffer.from(a.arquivo);
	const nome = anexos.nomeArquivo(a.descricao || `anexo-${id}`, a.tipo);
	res.setHeader('Content-Type', anexos.mimeDe(a.tipo, buf.slice(0, 8)));
	res.setHeader('Content-Length', buf.length);
	res.setHeader('Content-Disposition', `${req.query.baixar ? 'attachment' : 'inline'}; filename="${nome.replace(/[^\x20-\x7e]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(nome)}`);
	res.end(buf);
}

async function remover(req, res, lado, t) {
	const id = Number(req.params.anexo) || 0;
	const atuais = await listar(lado, t.codigo);
	const alvo = atuais.find((a) => a.id === id);
	if (!alvo) return res.status(404).json({ message: 'Anexo não encontrado neste título.' });
	await db_principal.transaction(async (transaction) => {
		await b.executar(`DELETE FROM ${b.PRI()}.${lado.tabela} WHERE ${lado.coluna} = :titulo AND ANEXO_ID = :id`, { titulo: t.codigo, id }, transaction);
		// O arquivo só sai quando nenhum outro registro aponta para ele
		const [outros] = await b.consultar(`SELECT ${['anexo_pedido', 'anexo_pedido_compra', 'anexo_conta_pagar', 'anexo_conta_receber']
			.map((x) => `(SELECT COUNT(*) FROM ${b.PRI()}.${x} WHERE ANEXO_ID = :id)`).join(' + ')} n`, { id }, transaction);
		if (!(Number(outros && outros.n) > 0)) await b.executar(`DELETE FROM ${b.PRI()}.anexo WHERE ID = :id`, { id }, transaction);
	});
	const lista = atuais.filter((a) => a.id !== id);
	await registrar(req, lado, t, atuais, lista, `anexo removido (${alvo.nome_arquivo})`);
	res.json({ message: `Anexo "${alvo.descricao}" removido.`, data: lista });
}

const doLado = (tipo) => ({
	listar: rota(tipo, 'Erro ao carregar os anexos.', async (req, res, lado, t) => res.json({
		data: await listar(lado, t.codigo), pode_alterar: true, aviso_alterar: '',
		limite_por_envio: anexos.LIMITE_POR_ENVIO, limite_por_registro: anexos.LIMITE_POR_REGISTRO, tamanho_maximo: anexos.tamanhoMaximo(await anexos.maxPacote()),
	})),
	incluir: rota(tipo, 'Erro ao incluir o anexo. Nada foi gravado.', incluir),
	abrir: rota(tipo, 'Erro ao abrir o anexo.', abrir),
	remover: rota(tipo, 'Erro ao remover o anexo. Nada foi alterado.', remover),
});

module.exports = { receber: doLado('R'), pagar: doLado('P') };
