const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const servico = require('../../services/financeiro/cobranca_bancaria');
const { b, T, ErroCobranca, n, data } = require('../../services/financeiro/cobranca_bancaria/comum');

/*
 * Cobrança registrada pelo SAX Web (rota /cobranca_bancaria): convênio do tipo de recebimento (Sicoob pela API v3 na
 * etapa 1), registro/prorrogação/baixa do boleto no banco, situação dos títulos, conferência e o webhook do banco.
 * Regras em services/financeiro/cobranca_bancaria. Permissões (desktop: Recebimentos > Cobrança > 113 e Lançamentos > 102):
 *   113.01 Acessar · 113.03 Registrar no banco · 113.04 Alterar e prorrogar no banco · 113.05 Configurar o convênio
 *   102.34 Baixar boleto manualmente no sistema do banco (API) · 101.01 consultar a configuração no tipo de recebimento
 */

const CAMINHOS = {
	113: 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Recebimentos &gt; Cobrança &gt; 113 - Bloquetos e arquivos de remessa para cobrança',
	102: 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Recebimentos &gt; Lançamentos/baixas &gt; 102 - Geral',
	101: 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Cadastros &gt; 101 - Tipos de pagamento/recebimento',
};
const PERM = {
	acessar: ['113.01', 'Acessar (113.01)', 'acessar a cobrança registrada'],
	registrar: ['113.03', 'Registrar no banco (113.03)', 'registrar boletos no banco'],
	alterar: ['113.04', 'Alterar e prorrogar no banco (113.04)', 'alterar ou prorrogar boletos no banco'],
	configurar: ['113.05', 'Configurar o convênio (113.05)', 'configurar o convênio de cobrança registrada'],
	baixarBanco: ['102.34', 'Baixar Boleto Manualmente no Sistema do Banco (API) (102.34)', 'baixar o boleto no banco'],
	tipoConsultar: ['101.01', 'Consultar (101.01)', 'consultar os tipos de pagamento/recebimento'],
};

async function exigir(req, res, [codigo, funcao, acao]) {
	if (await helper.verificarPermissao(codigo, req.userId)) return true;
	res.status(403).json({
		message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHOS[codigo.split('.')[0]]} &gt; Marcar ${funcao}</small>`,
		permissao: codigo,
	});
	return false;
}

function responderErro(res, erro, contexto) {
	if (erro instanceof ErroCobranca || (erro && erro.status && erro.name === 'ErroBaixa')) {
		return res.status(erro.status || 422).json({ message: erro.message, ...(erro.erros ? { erros: erro.erros } : {}), ...(erro.semScript ? { sem_script: true } : {}) });
	}
	console.error(`[Cobrança registrada] ${contexto}:`, erro);
	return res.status(500).json({ message: `Não foi possível ${contexto} agora.` });
}

const tipoDe = (req) => n(helper.verificarDecodificarPk(req.params.tipo));
const cnpjEmpresa = () => { try { return bancoEmpresa.atual().cnpj || ''; } catch (e) { return ''; } };

const LOG = {
	tabela: 'cobranca_convenio', entidade: 'Convênio de cobrança',
	ignorar: ['id', 'tipo_nome', 'filial', 'configurado', 'conta', 'cedente', 'webhook', 'conferido_ate', 'ultima_conferencia', 'ultimo_teste', 'ultima_mensagem',
		'atualizado_por', 'cifrado', 'canal', 'ultimo_nosso_numero'],
};
const paraLog = (c) => ({
	banco: c.banco, ambiente: c.ambiente === 'T' ? 'Testes' : 'Produção', numero_cliente: c.numero_cliente, modalidade: c.modalidade, conta_corrente: c.conta_corrente,
	registro: c.registro === 'M' ? 'Manual' : 'Automático', registrar_a_partir_de: c.registrar_a_partir_de, pix: c.pix === 'S' ? 'Sim' : 'Não', enviar_pdf: c.enviar_pdf === 'S' ? 'Sim' : 'Não',
	quem_nosso_numero: c.quem_nosso_numero === 'B' ? 'Banco' : 'MaestriaTech', proximo_nosso_numero: c.proximo_nosso_numero, ativo: c.ativo ? 'Ativa' : 'Desligada',
	certificado_origem: c.certificado_origem === 'D' ? 'O da empresa (MD-e)' : 'Próprio do convênio',
	client_id: c.credenciais.client_id ? 'Informado' : '', certificado: c.credenciais.certificado_enviado ? `${c.credenciais.titular} (validade ${data(c.credenciais.validade)})` : '',
});

// ------------------------------------------------------------------------------------------------ convênio

module.exports.convenio = async (req, res) => {
	try {
		if (!await exigir(req, res, PERM.tipoConsultar)) return;
		const c = await servico.convenios.ler(tipoDe(req));
		res.json(servico.convenios.paraTela(c, { cnpj: cnpjEmpresa() }));
	} catch (e) { responderErro(res, e, 'ler o convênio de cobrança'); }
};

module.exports.salvarConvenio = async (req, res) => {
	try {
		if (!await exigir(req, res, PERM.configurar)) return;
		const { antes, depois } = await servico.convenios.salvar(tipoDe(req), req.body || {}, req.userId);
		servico.tipos.limpar();
		await auditoria.registrar(req, {
			tabela: LOG.tabela, entidade: LOG.entidade, registroId: depois.tipo, acao: antes.configurado ? 'A' : 'I', antes: antes.configurado ? paraLog(antes) : null,
			depois: paraLog(depois), rotulos: servico.convenios.ROTULOS, descricao: `tipo de recebimento ${depois.tipo} - ${depois.tipo_nome}`,
		});
		res.json(servico.convenios.paraTela(depois, { cnpj: cnpjEmpresa() }));
	} catch (e) { responderErro(res, e, 'gravar o convênio de cobrança'); }
};

module.exports.testar = async (req, res) => {
	try {
		if (!await exigir(req, res, PERM.configurar)) return;
		const c = await servico.convenios.ler(tipoDe(req));
		if (!c.configurado) throw new ErroCobranca(422, 'Grave a configuração do convênio antes de testar.');
		res.json(await servico.conferencia.testar(c));
	} catch (e) { responderErro(res, e, 'testar a conexão com o banco'); }
};

module.exports.webhook = async (req, res) => {
	try {
		if (!await exigir(req, res, PERM.configurar)) return;
		const c = await servico.convenios.ler(tipoDe(req));
		if (!c.ativo) throw new ErroCobranca(422, 'Ative a cobrança pelo MaestriaTech antes de ligar o aviso de pagamento.');
		res.json(await servico.conferencia.ativarWebhook(c, cnpjEmpresa()));
	} catch (e) { responderErro(res, e, 'cadastrar o aviso de pagamento no banco'); }
};

/** Resumo do convênio para o card: boletos por situação, comandos com erro e últimas ocorrências. */
module.exports.resumo = async (req, res) => {
	try {
		if (!await exigir(req, res, PERM.tipoConsultar)) return;
		const c = await servico.convenios.ler(tipoDe(req));
		if (!c.configurado) return res.json({ situacoes: {}, fila: {}, ocorrencias: [] });
		const sit = await b.consultar(`SELECT SITUACAO AS s, COUNT(*) AS q FROM ${T.titulo()} WHERE CONVENIO_ID = :c GROUP BY SITUACAO`, { c: c.id });
		const fila = await b.consultar(`SELECT SITUACAO AS s, COUNT(*) AS q FROM ${T.fila()} WHERE CONVENIO_ID = :c AND (SITUACAO <> 'FEITO' OR CONCLUIDO_EM >= CURDATE()) GROUP BY SITUACAO`, { c: c.id });
		const ocorrencias = await b.consultar(`SELECT E.TIPO AS tipo, E.ORIGEM AS origem, E.NOSSO_NUMERO AS nosso_numero, E.DATA_OCORRENCIA AS data, E.VALOR_PAGO AS valor_pago,
			E.SITUACAO AS situacao, E.MENSAGEM AS mensagem, E.CONTA_RECEBER_ID AS titulo, E.CRIADO_EM AS criado_em
			FROM ${T.evento()} E WHERE E.CONVENIO_ID = :c AND E.TIPO <> 'AVISO' ORDER BY E.ID DESC LIMIT 20`, { c: c.id });
		res.json({
			situacoes: Object.fromEntries(sit.map((x) => [x.s, n(x.q)])), fila: Object.fromEntries(fila.map((x) => [x.s, n(x.q)])), ocorrencias,
			conferido_ate: c.conferido_ate, ultima_conferencia: c.ultima_conferencia, ultima_mensagem: c.ultima_mensagem,
		});
	} catch (e) { responderErro(res, e, 'ler o resumo da cobrança registrada'); }
};

/** "Processar agora" / "Conferir agora" (sem esperar as rotinas agendadas). */
module.exports.rotina = async (req, res) => {
	try {
		if (!await exigir(req, res, PERM.configurar)) return;
		res.json(await servico.rotina({ conferir: req.body && (req.body.conferir === true || req.body.conferir === 'S') }));
	} catch (e) { responderErro(res, e, 'processar a cobrança registrada'); }
};

// ------------------------------------------------------------------------------------------------ títulos

/** Situação no banco de vários títulos (coluna/selo das listagens): ?codigos=1,2,3 (até 500). */
module.exports.situacoes = async (req, res) => {
	try {
		const codigos = String(req.query.codigos || '').split(',').filter(Boolean).slice(0, 500).map((x) => n(helper.verificarDecodificarPk(x))).filter((x) => x > 0);
		const mapa = await servico.situacaoDosTitulos(codigos);
		res.json(Object.fromEntries([...mapa.entries()].map(([k, v]) => [k, {
			situacao: v.situacao, nosso_numero: v.nosso_numero, mensagem: v.mensagem, comando_pendente: v.comando_pendente,
			pagamento_avisado: !!v.pagamento_avisado, tem_pix: !!v.pix,
		}])));
	} catch (e) { responderErro(res, e, 'consultar a situação dos boletos'); }
};

module.exports.registrar = async (req, res) => {
	try {
		if (!await exigir(req, res, PERM.registrar)) return;
		const titulos = (Array.isArray(req.body && req.body.titulos) ? req.body.titulos : []).map((x) => n(helper.verificarDecodificarPk(x)));
		const resultado = await servico.registro.pedirRegistro(titulos, req.userId);
		for (const r of resultado.filter((x) => x.ok)) {
			await auditoria.registrar(req, {
				tabela: 'ct_receb', entidade: 'Título a receber', registroId: r.codigo, acao: 'A', antes: { boleto_banco: '' }, depois: { boleto_banco: 'Registro no banco solicitado' },
				rotulos: { boleto_banco: 'Boleto no banco' }, descricao: `doc. ${r.documento}`,
			});
		}
		res.json({ titulos: resultado, enviados: resultado.filter((x) => x.ok).length });
	} catch (e) { responderErro(res, e, 'registrar os boletos no banco'); }
};

module.exports.historico = async (req, res) => {
	try {
		if (!await exigir(req, res, PERM.acessar)) return;
		res.json(await servico.historicoDoTitulo(n(helper.verificarDecodificarPk(req.params.codigo))));
	} catch (e) { responderErro(res, e, 'ler o histórico do boleto no banco'); }
};

module.exports.segundaVia = async (req, res) => {
	try {
		if (!await exigir(req, res, PERM.acessar)) return;
		const r = await servico.segundaViaDoBanco(n(helper.verificarDecodificarPk(req.params.codigo)));
		const pdf = Buffer.from(r.pdf, 'base64');
		res.setHeader('Content-Type', 'application/pdf');
		res.setHeader('Content-Disposition', `inline; filename="${r.nome}"`);
		res.send(pdf);
	} catch (e) { responderErro(res, e, 'buscar a 2ª via no banco'); }
};

/** Prorrogar: grava o vencimento novo no título e manda a alteração ao banco. */
module.exports.prorrogar = async (req, res) => {
	try {
		if (!await exigir(req, res, PERM.alterar)) return;
		const codigo = n(helper.verificarDecodificarPk(req.params.codigo));
		const vencimento = data(req.body && req.body.vencimento);
		if (!vencimento) throw new ErroCobranca(422, 'Informe o novo vencimento.');
		if (vencimento < b.agora().data) throw new ErroCobranca(422, 'O novo vencimento não pode ser anterior a hoje.');
		const antes = await b.emTransacao(null, async (t) => {
			const [tit] = await b.consultar(`SELECT VENCIMENTO AS vencimento, TRIM(DOCUMENTO) AS documento, VALOR_PAGO AS pago FROM ${T.receber()} WHERE CODIGO = :c FOR UPDATE`, { c: codigo }, t);
			if (!tit) throw new ErroCobranca(404, 'Título não encontrado.');
			if (n(tit.pago) > 0) throw new ErroCobranca(409, 'O título já está baixado.');
			const boleto = await servico.registro.boletoAtual(t, codigo);
			if (!boleto || boleto.SITUACAO !== 'REGISTRADO') throw new ErroCobranca(409, 'O título não tem boleto registrado no banco pelo MaestriaTech.');
			await b.executar(`UPDATE ${T.receber()} SET VENCIMENTO = :v WHERE CODIGO = :c`, { v: vencimento, c: codigo }, t);
			return tit;
		});
		await servico.registro.pedirComando(codigo, 'ALTERAR', { vencimento }, req.userId);
		await auditoria.registrar(req, {
			tabela: 'ct_receb', entidade: 'Título a receber', registroId: codigo, acao: 'A', antes: { vencimento: data(antes.vencimento) }, depois: { vencimento },
			rotulos: { vencimento: 'Vencimento (prorrogado no banco)' }, descricao: `doc. ${antes.documento}`,
		});
		res.json({ ok: true, mensagem: 'Vencimento alterado; a prorrogação foi enviada ao banco.' });
	} catch (e) { responderErro(res, e, 'prorrogar o boleto'); }
};

/** Baixar só o boleto no banco (o título continua em aberto, ex.: cliente vai pagar de outro jeito). */
module.exports.baixarNoBanco = async (req, res) => {
	try {
		if (!await exigir(req, res, PERM.baixarBanco)) return;
		const codigo = n(helper.verificarDecodificarPk(req.params.codigo));
		await servico.registro.pedirComando(codigo, 'BAIXAR', null, req.userId);
		await auditoria.registrar(req, {
			tabela: 'ct_receb', entidade: 'Título a receber', registroId: codigo, acao: 'A', antes: { boleto_banco: 'Registrado' }, depois: { boleto_banco: 'Baixa no banco solicitada' },
			rotulos: { boleto_banco: 'Boleto no banco' },
		});
		res.json({ ok: true, mensagem: 'A baixa do boleto foi enviada ao banco. O título continua em aberto.' });
	} catch (e) { responderErro(res, e, 'baixar o boleto no banco'); }
};

// ------------------------------------------------------------------------------------------------ webhook (público)

/** POST /cobranca_bancaria/webhook/:chave — chamado pelo banco; a chave secreta da URL identifica o convênio. */
module.exports.receberWebhook = async (req, res) => {
	let conv = null;
	try {
		conv = await servico.convenios.porChaveWebhook(req.params.chave);
	} catch (e) {
		console.error('[Cobrança registrada] Webhook: erro ao localizar a chave', e.message);
		return res.status(500).json({ message: 'Erro ao processar o aviso.' });
	}
	if (!conv || !conv.ativo) return res.status(404).json({ message: 'Aviso não encontrado.' });
	res.status(200).json({ recebido: true });
	const corpo = req.body || {};
	setImmediate(() => servico.conferencia.receberWebhook(conv, corpo).catch((e) => console.error('[Cobrança registrada] Webhook:', e.message)));
};
