const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const anexos = require('../../services/vendas/anexos_venda');
const correio = require('../../services/compras/orcamento_compra_email');
const impressao = require('./orcamento_compra_impressao');
const { PERMISSOES, LOG, SITUACOES, aviso, exigir, pode, carregar, codigoDaRota, naoEncontrado, nomeTipo, inserirObservacao, agora } = require('./orcamento_compra_acoes').interno;

/*
 * Anexos e envio por e-mail do orçamento/pedido de compra (menu da consulta do desktop, VENDAS/ORCA_PED_COMPRA.pas:
 * Anexos1Click e EnviarOramentoPedidoPorEmail1Click), nas tabelas do desktop anexo + anexo_pedido_compra:
 *
 *   GET    /orcamentos_compra/:id/anexos           027.01 / 028.01  lista (sem o conteúdo)
 *   POST   /orcamentos_compra/:id/anexos           027.03 / 028.14  inclui { arquivos: [{ nome, descricao?, conteudo (base64) }] }
 *   GET    /orcamentos_compra/:id/anexos/:anexo    027.01 / 028.01  o arquivo (?baixar=1 para download)
 *   DELETE /orcamentos_compra/:id/anexos/:anexo    027.03 / 028.14  remove
 *   GET    /orcamentos_compra/:id/email            027.06 / 028.04  destinatário, mensagem, conta e anexos para a janela
 *   POST   /orcamentos_compra/:id/email            027.06 / 028.04  envia { para, cc, mensagem, pdf: { nome, conteudo }, anexos: [ids] }
 *
 * Tipos e limites dos arquivos: os mesmos dos anexos de vendas (services/vendas/anexos_venda.js). O envio fica nas
 * observações do registro e no histórico de alterações.
 */

const P = () => bancoEmpresa.prefixo();
const PRI = () => `${P()}_principal`;
const consultar = (sql, replacements = {}, transaction = null) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const executar = (sql, replacements = {}, transaction = null) => db_principal.query(sql, { replacements, transaction });
const inserir = (sql, replacements, transaction) => db_principal.query(sql, { replacements, transaction, type: QueryTypes.INSERT });
const ver = (c) => (c.pedido ? PERMISSOES.pedConsultar : PERMISSOES.consultar);
const alterar = (c) => ({ ...(c.pedido ? PERMISSOES.pedDadosEditar : PERMISSOES.alterar), acao: `incluir ou remover anexos de ${c.pedido ? 'pedidos' : 'orçamentos'} de compra` });
const enviar = (c) => ({ ...impressao.PERMISSOES[c.pedido ? 'pedido' : 'orcamento'], acao: `enviar ${c.pedido ? 'pedidos' : 'orçamentos'} de compra por e-mail` });
const nomes = (lista) => lista.map((a) => a.descricao).join(', ') || '(nenhum)';
const rotulos = { ...LOG.rotulos, anexos: 'Anexos', email: 'Envio por e-mail' };

async function listar(codigo) {
	const linhas = await consultar(`SELECT a.ID id, TRIM(a.DESCRICAO) descricao, TRIM(a.TIPO_ARQUIVO) tipo, LENGTH(a.ARQUIVO) tamanho,
			IF(a.DATA_CADASTRO > '1900-01-01', DATE_FORMAT(a.DATA_CADASTRO, '%Y-%m-%d'), NULL) data_cadastro
		FROM ${PRI()}.anexo_pedido_compra v JOIN ${PRI()}.anexo a ON a.ID = v.ANEXO_ID WHERE v.PEDIDO_ID = :codigo ORDER BY a.ID`, { codigo });
	return linhas.map((l) => ({
		id: Number(l.id), descricao: l.descricao || `Anexo ${l.id}`, tipo: l.tipo || '', tamanho: Number(l.tamanho) || 0,
		data_cadastro: l.data_cadastro, nome_arquivo: anexos.nomeArquivo(l.descricao || `anexo-${l.id}`, l.tipo),
	}));
}

async function arquivos(codigo, ids) {
	if (!ids.length) return [];
	const linhas = await consultar(`SELECT a.ID id, a.ARQUIVO arquivo, TRIM(a.DESCRICAO) descricao, TRIM(a.TIPO_ARQUIVO) tipo FROM ${PRI()}.anexo a
		JOIN ${PRI()}.anexo_pedido_compra v ON v.ANEXO_ID = a.ID AND v.PEDIDO_ID = :codigo WHERE a.ID IN (:ids) ORDER BY a.ID`, { codigo, ids });
	return linhas.filter((a) => a.arquivo).map((a) => {
		const conteudo = Buffer.isBuffer(a.arquivo) ? a.arquivo : Buffer.from(a.arquivo);
		return { id: Number(a.id), nome: anexos.nomeArquivo(a.descricao || `anexo-${a.id}`, a.tipo), mime: anexos.mimeDe(a.tipo, conteudo.slice(0, 8)), conteudo };
	});
}

/** Rota de um registro visível com a permissão conferida. */
const rota = (permissao, mensagem, rotina) => async (req, res) => {
	try {
		const c = await carregar(req, codigoDaRota(req));
		if (!c) return naoEncontrado(res);
		if (!(await exigir(req, res, permissao(c)))) return;
		await rotina(req, res, c);
	} catch (erro) {
		if (res.headersSent) return;
		if (erro instanceof correio.ErroEmail) return res.status(erro.status).json({ message: erro.message });
		console.error(`${mensagem}`, erro);
		const pacote = /max_allowed_packet|packet bigger/i.test(String((erro && (erro.message || (erro.parent && erro.parent.message))) || ''));
		res.status(pacote ? 413 : 500).json({ message: pacote ? 'O arquivo é maior do que o banco de dados aceita. Envie um arquivo menor (ou um de cada vez).' : mensagem });
	}
};

module.exports.listar = rota(ver, 'Erro ao carregar os anexos.', async (req, res, c) => {
	const perm = alterar(c);
	const podeAlterar = await pode(req, perm);
	res.json({
		data: await listar(c.codigo), pode_alterar: !!podeAlterar, aviso_alterar: podeAlterar ? '' : aviso(perm),
		limite_por_envio: anexos.LIMITE_POR_ENVIO, limite_por_registro: anexos.LIMITE_POR_REGISTRO, tamanho_maximo: anexos.tamanhoMaximo(await anexos.maxPacote()),
	});
});

module.exports.incluir = rota(alterar, 'Erro ao incluir o anexo. Nada foi gravado.', async (req, res, c) => {
	if (c.situacao === 'CA') return res.status(409).json({ message: `Este ${nomeTipo(c)} está cancelado: não recebe anexos.` });
	const atuais = await listar(c.codigo);
	const lidos = anexos.lerArquivos((req.body || {}).arquivos, { existentes: atuais.length, maxBytes: anexos.tamanhoMaximo(await anexos.maxPacote()) });
	if (lidos.erros.length) return res.status(422).json({ message: lidos.erros.join(' '), erros: lidos.erros });
	const hoje = agora().data;
	await db_principal.transaction(async (t) => {
		for (const a of lidos.arquivos) {
			const [id] = await inserir(`INSERT INTO ${PRI()}.anexo (DESCRICAO, TIPO_ARQUIVO, ARQUIVO, DATA_CADASTRO, DATA_ALTERACAO)
				VALUES (:descricao, :tipo, :arquivo, :hoje, :hoje)`, { descricao: a.descricao, tipo: a.tipo, arquivo: a.conteudo, hoje }, t);
			await inserir(`INSERT INTO ${PRI()}.anexo_pedido_compra (PEDIDO_ID, ANEXO_ID) VALUES (:pedido, :anexo)`, { pedido: c.codigo, anexo: id }, t);
		}
	});
	const lista = await listar(c.codigo);
	await auditoria.registrar(req, {
		...LOG, rotulos, registroId: c.codigo, acao: 'A', antes: { anexos: nomes(atuais) }, depois: { anexos: nomes(lista) },
		descricao: `nº ${c.codigo}: anexo incluído (${nomes(lidos.arquivos)})`.slice(0, 250),
	});
	res.status(201).json({ message: lidos.arquivos.length === 1 ? `Anexo "${lidos.arquivos[0].descricao}" incluído.` : `${lidos.arquivos.length} anexos incluídos.`, data: lista });
});

module.exports.abrir = rota(ver, 'Erro ao abrir o anexo.', async (req, res, c) => {
	const [a] = await arquivos(c.codigo, [Number(req.params.anexo) || 0]);
	if (!a) return res.status(404).json({ message: 'Anexo não encontrado neste registro.' });
	res.setHeader('Content-Type', a.mime);
	res.setHeader('Content-Length', a.conteudo.length);
	res.setHeader('Content-Disposition', `${req.query.baixar ? 'attachment' : 'inline'}; filename="${a.nome.replace(/[^\x20-\x7e]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(a.nome)}`);
	res.end(a.conteudo);
});

module.exports.remover = rota(alterar, 'Erro ao remover o anexo. Nada foi alterado.', async (req, res, c) => {
	const id = Number(req.params.anexo) || 0;
	const atuais = await listar(c.codigo);
	const alvo = atuais.find((a) => a.id === id);
	if (!alvo) return res.status(404).json({ message: 'Anexo não encontrado neste registro.' });
	await db_principal.transaction(async (t) => {
		await executar(`DELETE FROM ${PRI()}.anexo_pedido_compra WHERE PEDIDO_ID = :pedido AND ANEXO_ID = :id`, { pedido: c.codigo, id }, t);
		// O arquivo só sai quando nenhum outro registro aponta para ele
		const [outros] = await consultar(`SELECT ${['anexo_pedido', 'anexo_pedido_compra', 'anexo_conta_pagar', 'anexo_conta_receber']
			.map((x) => `(SELECT COUNT(*) FROM ${PRI()}.${x} WHERE ANEXO_ID = :id)`).join(' + ')} n`, { id }, t);
		if (!(Number(outros && outros.n) > 0)) await executar(`DELETE FROM ${PRI()}.anexo WHERE ID = :id`, { id }, t);
	});
	const lista = atuais.filter((a) => a.id !== id);
	await auditoria.registrar(req, {
		...LOG, rotulos, registroId: c.codigo, acao: 'A', antes: { anexos: nomes(atuais) }, depois: { anexos: nomes(lista) },
		descricao: `nº ${c.codigo}: anexo removido (${alvo.nome_arquivo})`.slice(0, 250),
	});
	res.json({ message: `Anexo "${alvo.descricao}" removido.`, data: lista });
});

module.exports.dadosEmail = rota(enviar, 'Erro ao preparar o e-mail.', async (req, res, c) => {
	// Os anexos só aparecem para quem consulta o registro
	const [dados, lista] = await Promise.all([correio.sugestao(c.codigo, c), pode(req, ver(c)).then((ok) => (ok ? listar(c.codigo) : []))]);
	res.json({ codigo: c.codigo, tipo: c.pedido ? 'pedido' : 'orcamento', situacao_nome: SITUACOES[c.situacao] || c.situacao, ...dados, anexos: lista });
});

module.exports.enviarEmail = rota(enviar, 'Erro ao enviar o e-mail.', async (req, res, c) => {
	const corpo = req.body || {};
	const envio = correio.conferirEnvio(corpo);
	const pdf = Buffer.from(String((corpo.pdf && corpo.pdf.conteudo) || '').replace(/^data:[^,]*,/, ''), 'base64');
	if (pdf.slice(0, 4).toString() !== '%PDF') envio.erros.push(`O PDF do ${nomeTipo(c)} não foi gerado. Tente de novo.`);
	const ids = [...new Set((Array.isArray(corpo.anexos) ? corpo.anexos : []).map(Number).filter((x) => Number.isInteger(x) && x > 0))].slice(0, anexos.LIMITE_POR_REGISTRO);
	if (ids.length && !(await exigir(req, res, ver(c)))) return;
	const escolhidos = await arquivos(c.codigo, ids);
	if (escolhidos.length !== ids.length) envio.erros.push('Um dos anexos escolhidos não existe mais. Abra o envio de novo.');
	if (envio.erros.length) return res.status(422).json({ message: envio.erros.join(' '), erros: envio.erros });

	const nomePdf = anexos.nomeArquivo(String((corpo.pdf && corpo.pdf.nome) || '').slice(0, 100) || `${c.pedido ? 'pedido' : 'orcamento'}-de-compra-${c.codigo}`, '.PDF');
	const r = await correio.enviarAoFornecedor(c.codigo, {
		pedido: c.pedido, para: envio.para, cc: envio.cc, mensagem: envio.mensagem,
		anexos: [{ filename: nomePdf, content: pdf, contentType: 'application/pdf' }, ...escolhidos.map((a) => ({ filename: a.nome, content: a.conteudo, contentType: a.mime }))],
	});
	const destino = `${envio.para.join(', ')}${envio.cc.length ? ` (cópia: ${envio.cc.join(', ')})` : ''}`;
	const comAnexos = escolhidos.length ? ` com ${escolhidos.map((a) => a.nome).join(', ')}` : '';
	// O e-mail já saiu: falha ao registrar não pode parecer falha no envio (o usuário mandaria de novo)
	let avisoRegistro = '';
	try {
		await inserirObservacao(c.codigo, Number(req.userId) || 0, `ENVIADO POR E-MAIL pelo MaestriaTech para ${destino}${comAnexos}`);
		await auditoria.registrar(req, {
			...LOG, rotulos, registroId: c.codigo, acao: 'A', antes: { email: '' }, depois: { email: `${destino}${comAnexos}` },
			descricao: `nº ${c.codigo} enviado por e-mail para ${destino}`.slice(0, 250),
		});
	} catch (erro) {
		console.error(`[Compra ${c.codigo}] registro do envio por e-mail:`, erro);
		avisoRegistro = ' O envio não pôde ser registrado nas observações.';
	}
	res.json({ message: `E-mail enviado para ${destino}.${avisoRegistro}`, ...r });
});
