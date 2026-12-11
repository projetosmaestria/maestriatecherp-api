const { QueryTypes } = require('sequelize');
const db = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const contexto = require('../../utils/contexto_requisicao');
const notificacao = require('../../utils/notificacao');
const limiteTaxa = require('../../utils/limite_taxa');
const linkPublico = require('../../utils/link_publico');
const linkCalc = require('../../services/compras/cotacao_link');
const regrasLink = require('./orcamento_link')._interno;

/*
 * Link online do orçamento/pedido — página do cliente, SEM login. /orcamento_publico, fora do verificarjwt (endpoints.js).
 *
 * Como a cotação pública e o portal do projeto: quem chama é só o front do SAX Web (App\Controllers\OrcamentoCliente),
 * pelo servidor, com x-chave-front, x-ip-visitante e x-navegador-visitante (utils/link_publico.js); o token do link
 * (43 caracteres) vai no corpo JSON, nunca na URL.
 *
 *   POST /orcamento_publico/conferir   { token }   204 se o link vale (sem registrar acesso)
 *   POST /orcamento_publico/abrir      { token }   dados da página; registra o acesso. No primeiro acesso, avisa no sino o
 *                                                  vendedor do registro (e quem gerou o link, se for outra pessoa)
 *   POST /orcamento_publico/documento  { token }   o documento pronto (HTML do modelo de documento padrão, para o front
 *                                                  gerar o PDF); 404 sem_modelo quando a empresa não tem modelo
 *
 * Os dados vêm do mesmo provedor do modelo de documento (services/documentos/provedores/venda.js), montados com acesso
 * de sistema (o link já autoriza ver aquele registro) e filtrados por lista branca: empresa, cliente (nome e cidade),
 * itens e serviços com preço, totais, parcelas, validade, observações e o contato do vendedor. Nunca custo, margem,
 * comissão, estoque, dado fiscal interno ou documento do cliente.
 * Link inexistente, alterado, revogado, vencido, de registro cancelado/reprovado/excluído, de orçamento que virou pedido
 * ou de outra empresa: sempre o mesmo 404.
 */

const PRI = () => `${bancoEmpresa.prefixo()}_principal`;
const consultar = (sql, replacements) => db.query(sql, { replacements, type: QueryTypes.SELECT });
const executar = (sql, replacements) => db.query(sql, { replacements });

const MENSAGEM_INVALIDO = 'Link inválido ou expirado. Peça um novo link a quem enviou o orçamento.';
const limites = {
	porIp: limiteTaxa.criar({ limite: 300, janelaMs: 10 * 60000 }),
	invalidosPorIp: limiteTaxa.criar({ limite: 20, janelaMs: 60 * 60000, bloqueioMs: 60 * 60000 }),
	documentosPorLink: limiteTaxa.criar({ limite: 60, janelaMs: 60 * 60000 }),
};

const naoEncontrado = (res) => res.status(404).json({ message: MENSAGEM_INVALIDO });
function muitasTentativas(res, segundos) {
	if (segundos > 0) res.set('Retry-After', String(segundos));
	return res.status(429).json({ message: 'Muitas tentativas seguidas. Aguarde alguns minutos e tente de novo.' });
}

/* ---------- middlewares ---------- */

const chaveFront = linkPublico.chaveFront({ rotulo: 'Orçamento online', maxCorpo: () => 8 * 1024 });

function limitePorIp(req, res, next) {
	const ip = req.ipVisitante;
	if (limites.invalidosPorIp.bloqueado(ip)) return muitasTentativas(res, limites.invalidosPorIp.segundosRestantes(ip));
	if (!limites.porIp.consumir(ip)) return muitasTentativas(res, limites.porIp.segundosRestantes(ip));
	next();
}

/* ---------- link ---------- */

/** Link válido com o registro: { id, orcamento, filial, fase, criado_por, primeiro_acesso, registro } ou null. */
async function localizar(token) {
	if (!linkCalc.tokenComFormato(token)) return null;
	const hash = linkCalc.hashToken(token);
	const [l] = await consultar(`SELECT l.ID id, l.ORCAMENTO_ID orcamento, l.FILIAL filial, l.FASE fase, l.TOKEN_HASH hash, l.CRIADO_POR criado_por,
			DATE_FORMAT(l.EXPIRA_EM, '%Y-%m-%d %H:%i:%s') expira_em, l.REVOGADO_EM revogado_em, l.PRIMEIRO_ACESSO primeiro_acesso,
			c.TIPO tipo, c.SITUACAO situacao, c.VENDEDOR vendedor, c.FILIAL filial_registro
		FROM ${PRI()}.orcamento_link l JOIN ${PRI()}.cad_orca c ON c.CODIGO = l.ORCAMENTO_ID
		WHERE l.TOKEN_HASH = :hash`, { hash }).catch((erro) => {
		if (erro && erro.parent && erro.parent.errno === 1146) return []; // base sem o script
		throw erro;
	});
	if (!l || !linkCalc.mesmoHash(l.hash, hash) || l.revogado_em || l.expira_em <= regrasLink.agora()) return null;
	const registro = { codigo: Number(l.orcamento), tipo: String(l.tipo), situacao: l.situacao, vendedor: Number(l.vendedor) || 0, filial: Number(l.filial_registro) || 0 };
	if (!regrasLink.linkValeParaRegistro(l, registro)) return null;
	return { id: Number(l.id), orcamento: registro.codigo, filial: Number(l.filial) || registro.filial, fase: l.fase, criado_por: Number(l.criado_por) || 0, primeiro_acesso: l.primeiro_acesso, expira_em: l.expira_em, registro };
}

async function linkDaRequisicao(req, res) {
	const link = await localizar(req.body && req.body.token);
	if (link) return link;
	const ip = req.ipVisitante;
	limites.invalidosPorIp.consumir(ip);
	if (limites.invalidosPorIp.bloqueado(ip)) muitasTentativas(res, limites.invalidosPorIp.segundosRestantes(ip));
	else naoEncontrado(res);
	return null;
}

async function registrarAcesso(req, link, acao) {
	const t = regrasLink.agora();
	await executar(`INSERT INTO ${PRI()}.orcamento_link_acesso (LINK_ID, DATA_HORA, IP, NAVEGADOR, ACAO) VALUES (:id, :t, :ip, :nav, :acao)`,
		{ id: link.id, t, ip: String(req.ipVisitante || '').slice(0, 45), nav: req.navegadorVisitante || null, acao });
	await executar(`UPDATE ${PRI()}.orcamento_link SET PRIMEIRO_ACESSO = COALESCE(PRIMEIRO_ACESSO, :t), ULTIMO_ACESSO = :t,
		ACESSOS = ACESSOS + :soma WHERE ID = :id`, { id: link.id, t, soma: acao === 'V' ? 1 : 0 });
}

/** Sino do vendedor (e de quem gerou o link) no primeiro acesso do cliente. */
async function avisarPrimeiroAcesso(link, dados) {
	const doc = (dados && dados.documento) || {};
	const cliente = (dados && dados.cliente && (dados.cliente.apelido || dados.cliente.nome)) || 'O cliente';
	const tipo = String(doc.tipo || (link.fase === 'P' ? 'Pedido' : 'Orçamento'));
	const destino = link.fase === 'P' ? 'general/sales' : 'general/quotes';
	const quando = regrasLink.dataHoraBr(regrasLink.agora());
	for (const usuario of [...new Set([link.registro.vendedor, link.criado_por].filter((u) => u > 0))]) {
		await notificacao.criar(usuario, {
			tipo: 'AVISO', titulo: `${cliente} abriu o ${tipo.toLowerCase()} ${link.orcamento}`.slice(0, 150),
			mensagem: `${cliente} abriu o link online do ${tipo.toLowerCase()} nº ${link.orcamento} em ${quando}.`,
			link: destino, registroTabela: 'cad_orca', registroId: link.orcamento,
		}).catch((e) => console.error('[Orçamento online] aviso no sino:', e.message));
	}
}

/** Dados do registro montados com acesso de sistema (o link autoriza só este registro). */
function comAcessoDeSistema(link, funcao) {
	const req = { userId: link.criado_por || link.registro.vendedor, supervisor: 'N', restrito: true, params: {}, query: {}, body: {}, headers: {} };
	return contexto.executar({ userId: req.userId, supervisor: 'N', restrito: true }, () => funcao(req));
}

function erroServidor(res, erro, onde) {
	if (erro instanceof bancoEmpresa.ErroSemEmpresa) return naoEncontrado(res);
	if (erro && erro.status === 404) return naoEncontrado(res);
	console.error(`[Orçamento online] ${onde}:`, erro && erro.message ? erro.message : erro);
	if (!res.headersSent) res.status(503).json({ message: 'Não foi possível atender agora. Tente de novo em alguns minutos.' });
}

/* ---------- página ---------- */

const n = (v) => Number(v) || 0;
const s = (v) => String(v ?? '').trim();
const item = (i) => ({
	descricao: s(i.descricao), complemento: s(i.complemento), unidade: s(i.unidade), quantidade: n(i.quantidade), unitario: n(i.unitario),
	desconto: n(i.desconto), unitario_liquido: n(i.unitario_liquido), total: n(i.total),
});

function paraPagina(dados, link, temModelo) {
	const e = dados.empresa || {};
	const d = dados.documento || {};
	const c = dados.cliente || {};
	const v = dados.vendedor || {};
	const t = dados.totais || {};
	const ehLogo = /^data:image\/(png|jpeg|gif);base64,/.test(String(e.logo || '')) && String(e.logo).length <= 600 * 1024;
	return {
		empresa: {
			nome: s(e.nome_fantasia || e.razao_social), razao_social: s(e.razao_social), cnpj: s(e.cnpj), endereco: s(e.endereco), bairro: s(e.bairro),
			cidade_uf: s(e.cidade_uf), telefone: s(e.telefone), email: s(e.email), site: s(e.site), logo: ehLogo ? e.logo : null,
		},
		documento: {
			tipo: s(d.tipo) || (link.fase === 'P' ? 'Pedido de venda' : 'Orçamento'), numero: s(d.numero), situacao: s(d.situacao),
			data_emissao: s(d.data_emissao), validade: link.fase === 'O' ? s(d.validade) : '', previsao_entrega: s(d.previsao_entrega),
			forma_pagamento: s(d.forma_pagamento), tipo_frete: s(d.tipo_frete), contato: s(d.contato), observacoes: s(d.observacoes),
		},
		cliente: { nome: s(c.nome), apelido: s(c.apelido), cidade_uf: s(c.cidade_uf) },
		vendedor: {
			nome: s(v.nome), telefone: s(v.telefone), celular: s(v.celular), email: s(v.email),
			whatsapp: linkCalc.celularWhatsapp(v.celular) || '',
		},
		itens: (dados.itens || []).map(item),
		servicos: (dados.servicos || []).map(item),
		parcelas: (dados.parcelas || []).map((p) => ({ numero: n(p.numero), vencimento: s(p.vencimento), valor: n(p.valor), tipo_recebimento: s(p.tipo_recebimento) })),
		totais: {
			produtos_bruto: n(t.produtos_bruto), servicos_bruto: n(t.servicos_bruto), descontos: n(t.desconto_produtos) + n(t.desconto_servicos),
			frete: n(t.frete), seguro: n(t.seguro), outras_despesas: n(t.outras_despesas), ipi: n(t.ipi), icms_st: n(t.icms_st), geral: n(t.geral),
		},
		link: { expira_em: link.expira_em },
		pdf: !!temModelo,
	};
}

async function modeloDisponivel(req, link) {
	const modelos = require('../../services/documentos/modelos');
	const tipo = link.fase === 'P' ? 'pedido_venda' : 'orcamento_venda';
	const lista = await modelos.disponiveis(req, tipo, link.registro.filial).catch(() => []);
	return lista.length > 0;
}

/* ---------- rotas ---------- */

/** POST /orcamento_publico/conferir */
async function conferir(req, res) {
	try {
		const link = await linkDaRequisicao(req, res);
		if (link) res.status(204).send();
	} catch (erro) { erroServidor(res, erro, 'conferir'); }
}

/** POST /orcamento_publico/abrir */
async function abrir(req, res) {
	try {
		const link = await linkDaRequisicao(req, res);
		if (!link) return;
		const venda = require('../../services/documentos/provedores/venda');
		const { dados, temModelo } = await comAcessoDeSistema(link, async (reqSistema) => {
			const lido = await venda.carregar(reqSistema, link.orcamento, { extras: false });
			return { dados: lido.dados, temModelo: await modeloDisponivel(reqSistema, link) };
		});
		await registrarAcesso(req, link, 'V');
		if (!link.primeiro_acesso) await avisarPrimeiroAcesso(link, dados);
		res.set('Cache-Control', 'no-store');
		res.json(paraPagina(dados, link, temModelo));
	} catch (erro) { erroServidor(res, erro, 'abrir'); }
}

/** POST /orcamento_publico/documento — HTML do modelo de documento padrão (o front gera o PDF). */
async function documento(req, res) {
	try {
		const link = await linkDaRequisicao(req, res);
		if (!link) return;
		if (!limites.documentosPorLink.consumir(`L${link.id}`)) return muitasTentativas(res, limites.documentosPorLink.segundosRestantes(`L${link.id}`));
		const pronto = await comAcessoDeSistema(link, async (reqSistema) => {
			const interno = require('../geral/documento_modelo')._interno;
			const modelos = require('../../services/documentos/modelos');
			const motor = require('../../services/documentos/motor');
			const catalogo = require('../../services/documentos/catalogo');
			const { dados, registro: r, tipo, completar } = await interno.dadosDoRegistro(reqSistema, link.orcamento);
			let modelo;
			try { modelo = await modelos.escolher(reqSistema, tipo, r.filial); } catch (e) { return null; }
			if (completar) await completar([modelo.conteudo, modelo.cabecalho, modelo.rodape].join(' '));
			const titulo = `${catalogo.TIPOS[tipo].nome} ${r.codigo}`;
			const montado = motor.montar(modelo, tipo, dados, titulo);
			return { html: montado.html, orientacao: montado.orientacao, nome_arquivo: `${tipo.replace('_venda', '')}-${r.codigo}` };
		});
		if (!pronto) return res.status(404).json({ message: 'O PDF deste documento não está disponível. Peça o arquivo a quem enviou o link.', sem_modelo: true });
		await registrarAcesso(req, link, 'D');
		res.set('Cache-Control', 'no-store');
		res.json(pronto);
	} catch (erro) { erroServidor(res, erro, 'documento'); }
}

module.exports = { chaveFront, limitePorIp, conferir, abrir, documento };
