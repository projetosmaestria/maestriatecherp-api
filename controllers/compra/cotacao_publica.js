const crypto = require('crypto');
const db_principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const auditoria = require('../../utils/auditoria');
const notificacao = require('../../utils/notificacao');
const limiteTaxa = require('../../utils/limite_taxa');
const linkCalc = require('../../services/compras/cotacao_link');
const { interno: c } = require('./cotacao_compra');
const { interno: acoes } = require('./cotacao_compra_acoes');
const semCadastroCtrl = require('./cotacao_sem_cadastro');
const semCadastroRegras = require('../../services/compras/item_sem_cadastro');

/*
 * Página do fornecedor na cotação de compra (sem login): /cotacao_publica, fora do verificarjwt (endpoints.js).
 *
 * Quem chama é só o front do SAX Web (App\Controllers\CotacaoFornecedor), pelo servidor — o navegador do fornecedor
 * nunca chama a API. O front decifra o código do link (CNPJ + token, AES-256-GCM com a chave dele), chama a API da
 * empresa (/cnpj/<cnpj>/cotacao_publica/...) e manda:
 *   x-chave-front          chave compartilhada (LINK_PUBLICO_CHAVE_FRONT no .env dos dois lados), comparada em tempo constante;
 *                          sem ela configurada (ou diferente) nada é atendido
 *   x-ip-visitante         IP do fornecedor (limites e registro de acesso)
 *   x-navegador-visitante  user-agent do fornecedor (registro de acesso, truncado)
 * e, no corpo JSON, o token do link (43 caracteres; nunca na URL, para não ir para logs).
 *
 *   POST /cotacao_publica/conferir   { token }              204 se o link vale (a página só abre com ele), sem registrar acesso
 *   POST /cotacao_publica/abrir      { token }              dados da página; registra o acesso ("visto")
 *   POST /cotacao_publica/rascunho   { token, resposta }    rascunho automático (só tabelas da web, não vai para o mapa)
 *   POST /cotacao_publica/enviar     { token, resposta }    envia (ou corrige até o prazo) a proposta: grava como a resposta
 *                                                           digitada pelo comprador (gravarRespostaFornecedor), com
 *                                                           RESPONDIDO_POR = 'F', copia para valor_cota, log e aviso no sino
 *   POST /cotacao_publica/recusar    { token, motivo, contato_nome }
 *   POST /cotacao_publica/anexo      { token, anexo }       arquivo marcado "enviar ao fornecedor" (base64), pela chave
 *                                                           opaca do anexo: de uma solicitação de serviço, de um item sem
 *                                                           cadastro (do comprador ou da solicitação) ou enviado por ele
 *   POST /cotacao_publica/anexo_enviar  { token, item, anexo: { nome, conteudo } }  foto/ficha técnica (JPG, PNG, WEBP,
 *                                                           GIF ou PDF até 5 MB, 5 por item) do fornecedor para um item sem
 *                                                           cadastro (chave opaca do item)
 *   POST /cotacao_publica/anexo_excluir { token, anexo }    apaga um arquivo que ele mesmo enviou
 *
 * Itens sem cadastro (decisões de 18/11/2026, docs/compras/item_sem_cadastro.md): aparecem em `itens_sem_cadastro`
 * (descrição, especificação, unidade, quantidade) com a chave opaca própria (chaveItem com tipo 'N'); a resposta vem em
 * `resposta.itens_sem_cadastro` com preço, desconto, IPI, prazo e o que ele oferece (marca, modelo, descrição da oferta,
 * código no fornecedor) e vai para cotacao_item_sem_cadastro_valor (só da web).
 *
 * Serviços: aparecem em `servicos` (escopo, local, data desejada) com a chave opaca própria (chaveItem com tipo 'S'); a
 * resposta deles vem em `resposta.servicos` (preço, desconto, prazo de execução, observação) e grava valor_cota e
 * cotacao_resposta_item com PROD_SERV = 'S'.
 *
 * Link inexistente, alterado, revogado, vencido, de cotação fechada (aprovada, cancelada, com orçamento do fornecedor),
 * de fornecedor que saiu da cotação ou de outra empresa: sempre a mesma resposta 404. Os itens da página têm uma chave
 * opaca (chaveItem); a gravação só aceita os itens da própria cotação e só o par cotação × fornecedor do link.
 * Nunca devolve custo, preço pago, outros fornecedores nem os preços deles.
 */

const P = () => bancoEmpresa.prefixo();
const { consultar, executar, agora, numero } = c;

const MENSAGEM_INVALIDO = 'Link inválido ou expirado. Peça um novo link ao comprador.';
const MAX_CORPO = 200 * 1024;
// Envio de foto/ficha técnica do fornecedor: até 5 MB em base64 (≈ 6,7 MB) mais o resto do corpo
const MAX_CORPO_ANEXO = 7 * 1024 * 1024;
const LOGO_MAX = 400 * 1024;

// Limites em memória (o front também limita por IP com o Throttler do CodeIgniter)
const limites = {
	porIp: limiteTaxa.criar({ limite: 300, janelaMs: 10 * 60000 }),
	invalidosPorIp: limiteTaxa.criar({ limite: 20, janelaMs: 60 * 60000, bloqueioMs: 60 * 60000 }),
	gravacoesPorLink: limiteTaxa.criar({ limite: 300, janelaMs: 60 * 60000 }),
};

const naoEncontrado = (res) => res.status(404).json({ message: MENSAGEM_INVALIDO });
function muitasTentativas(res, segundos) {
	if (segundos > 0) res.set('Retry-After', String(segundos));
	return res.status(429).json({ message: 'Muitas tentativas seguidas. Aguarde alguns minutos e tente de novo.' });
}

/* ---------- Middlewares ---------- */

const digest = (v) => crypto.createHash('sha256').update(String(v || ''), 'utf8').digest();

/** Só o front, com a chave compartilhada; também fixa o IP do visitante para limites, registro e auditoria. */
function chaveFront(req, res, next) {
	const esperada = String(process.env.LINK_PUBLICO_CHAVE_FRONT || '');
	const recebida = String(req.headers['x-chave-front'] || '');
	const ok = esperada.length >= 32 && recebida.length > 0 && crypto.timingSafeEqual(digest(esperada), digest(recebida));
	if (!ok) {
		if (esperada.length < 32) console.error('[Cotação pública] LINK_PUBLICO_CHAVE_FRONT não configurada (mín. 32 caracteres): rota desligada.');
		return res.status(403).json({ message: 'Acesso negado.' });
	}
	const ip = String(req.headers['x-ip-visitante'] || '').trim();
	req.ipVisitante = /^[0-9a-fA-F:.]{2,45}$/.test(ip) ? ip : String(req.ip || '').replace(/^::ffff:/, '');
	req.navegadorVisitante = String(req.headers['x-navegador-visitante'] || '').replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 255);
	// A auditoria lê o IP de x-forwarded-for
	req.headers['x-forwarded-for'] = req.ipVisitante;
	const maximo = /\/anexo_enviar\/?$/.test(String(req.path || '')) ? MAX_CORPO_ANEXO : MAX_CORPO;
	if (Number(req.headers['content-length'] || 0) > maximo) return res.status(413).json({ message: maximo === MAX_CORPO ? 'Resposta grande demais.' : 'Arquivo grande demais (até 5 MB).' });
	next();
}

function limitePorIp(req, res, next) {
	const ip = req.ipVisitante;
	if (limites.invalidosPorIp.bloqueado(ip)) return muitasTentativas(res, limites.invalidosPorIp.segundosRestantes(ip));
	if (!limites.porIp.consumir(ip)) return muitasTentativas(res, limites.porIp.segundosRestantes(ip));
	next();
}

/* ---------- Link ---------- */

/** Link válido: { id, cotacao, fornecedor, hash, situacao, ... } ou null. */
async function localizar(token) {
	if (!linkCalc.tokenComFormato(token)) return null;
	const hash = linkCalc.hashToken(token);
	const p = `${P()}_principal`;
	const [r] = await consultar(`
		SELECT r.ID id, r.COTACAO cotacao, r.FORNECEDOR fornecedor, r.TOKEN_HASH hash, r.SITUACAO situacao,
		       DATE_FORMAT(r.LINK_EXPIRA_EM, '%Y-%m-%d %H:%i:%s') expira, r.LINK_REVOGADO_EM revogado, r.LINK_CRIADO_POR criado_por,
		       DATE_FORMAT(r.RESPONDIDO_EM, '%Y-%m-%d %H:%i:%s') respondido_em, r.RESPONDIDO_POR respondido_por,
		       c.SITUACAO cotacao_situacao, DATE_FORMAT(cp.PRAZO_RESPOSTA, '%Y-%m-%d %H:%i:%s') prazo, cp.ENCERRADA_EM encerrada,
		       (SELECT COALESCE(MAX(fc.ORCAMENTO), -1) FROM ${p}.for_cota fc WHERE fc.COTACAO = r.COTACAO AND fc.FORNECEDOR = r.FORNECEDOR) orcamento
		  FROM ${p}.cotacao_fornecedor_resposta r
		  JOIN ${p}.cad_cota c ON c.CODIGO = r.COTACAO
		  LEFT JOIN ${p}.cotacao_complemento cp ON cp.COTACAO = r.COTACAO
		 WHERE r.TOKEN_HASH = :hash`, { hash });
	const t = agora().dataHora;
	if (!r || !linkCalc.mesmoHash(r.hash, hash)) return null;
	if (r.revogado || r.situacao === 'X' || !r.expira || r.expira <= t) return null;
	if (r.cotacao_situacao !== 'EA' || Number(r.orcamento) !== 0 || r.encerrada) return null;
	if (r.prazo && r.prazo < t) return null;
	return { ...r, cotacao: Number(r.cotacao), fornecedor: Number(r.fornecedor), id: Number(r.id) };
}

/** Lê o token do corpo; inválido conta como tentativa errada do IP. Responde e devolve null quando não serve. */
async function linkDaRequisicao(req, res) {
	const link = await localizar(req.body && req.body.token);
	if (link) return link;
	const ip = req.ipVisitante;
	limites.invalidosPorIp.consumir(ip);
	if (limites.invalidosPorIp.bloqueado(ip)) muitasTentativas(res, limites.invalidosPorIp.segundosRestantes(ip));
	else naoEncontrado(res);
	return null;
}

async function registrarAcesso(req, link, acao, transaction) {
	const p = `${P()}_principal`;
	const t = agora().dataHora;
	await executar(`INSERT INTO ${p}.cotacao_link_acesso (RESPOSTA_ID, DATA_HORA, IP, NAVEGADOR, ACAO) VALUES (:id, :t, :ip, :nav, :acao)`,
		{ id: link.id, t, ip: req.ipVisitante.slice(0, 45), nav: req.navegadorVisitante, acao }, transaction);
	await executar(`UPDATE ${p}.cotacao_fornecedor_resposta SET PRIMEIRO_ACESSO = COALESCE(PRIMEIRO_ACESSO, :t), ULTIMO_ACESSO = :t, ACESSOS = ACESSOS + 1,
		SITUACAO = IF(SITUACAO IN ('N', 'E'), 'V', SITUACAO) WHERE ID = :id`, { id: link.id, t }, transaction);
}

/** Erro de banco/servidor: não confunde com link inválido. */
function erroServidor(res, erro, onde) {
	if (erro instanceof bancoEmpresa.ErroSemEmpresa) return naoEncontrado(res);
	console.error(`[Cotação pública] ${onde}:`, erro && erro.message ? erro.message : erro);
	return res.status(503).json({ message: 'Não foi possível atender agora. Tente de novo em alguns minutos.' });
}

/* ---------- Dados da página ---------- */

function tipoImagem(buffer) {
	const hex = buffer.subarray(0, 4).toString('hex').toUpperCase();
	if (hex.startsWith('FFD8')) return 'image/jpeg';
	if (hex.startsWith('89504E47')) return 'image/png';
	if (hex.startsWith('47494638')) return 'image/gif';
	return null;
}

const textoValido = (t) => (/[\p{L}\p{N}]/u.test(String(t ?? '')) ? String(t).trim() : '');
const telefoneValido = (t) => (String(t || '').replace(/\D/g, '').replace(/^0+/, '').length >= 10 && !/^(\d)\1+$/.test(String(t).replace(/\D/g, '')) ? String(t).trim() : '');

async function empresaDaCotacao(filial) {
	const [e] = await consultar(`SELECT FILIAL filial, COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), NULLIF(TRIM(NOME_REDUZ), ''), TRIM(RAZAO_SOCIAL)) nome,
		TRIM(RAZAO_SOCIAL) razao_social, TRIM(CIDADE) cidade, TRIM(ESTADO) uf, TRIM(TELEFONE) telefone, LOGOMARCA logomarca, LOGONFE logonfe
		FROM ${P()}_principal.empresas WHERE ${Number(filial) > 0 ? 'FILIAL = :filial' : "COALESCE(ATIVO, 'S') <> 'N'"} ORDER BY FILIAL LIMIT 1`, { filial: Number(filial) || 0 });
	if (!e) return { nome: '', cidade: '', uf: '', telefone: '', logo: null };
	const imagem = [e.logomarca, e.logonfe].map((b) => (b ? Buffer.from(b) : null)).find((b) => b && b.length > 0 && b.length <= LOGO_MAX && tipoImagem(b));
	return {
		nome: e.nome || '', razao_social: e.razao_social || '', cidade: textoValido(e.cidade), uf: textoValido(e.uf), telefone: telefoneValido(e.telefone),
		logo: imagem ? `data:${tipoImagem(imagem)};base64,${imagem.toString('base64')}` : null,
	};
}

/** Itens da cotação com a chave opaca do link (mesma ordem da cotação). */
const itensComChave = (k, link) => k.itens.map((i, n) => ({ ...i, chave: linkCalc.chaveItem(link.hash, i.produto), rotulo: `Item ${n + 1} (${i.descricao})` }));
const servicosComChave = (k, link) => (k.servicos || []).map((i, n) => ({ ...i, chave: linkCalc.chaveItem(link.hash, i.servico, 'S'), rotulo: `Serviço ${n + 1} (${i.descricao})` }));
/** Itens sem cadastro ainda abertos (os cadastrados já estão em itens/servicos), com a chave opaca própria. */
const semCadastroComChave = (k, link) => (k.itens_sem_cadastro || []).filter((i) => i.situacao === 'A')
	.map((i, n) => ({ ...i, chave: linkCalc.chaveItem(link.hash, i.id, 'N'), rotulo: `Item sem cadastro ${n + 1} (${i.descricao})` }));
const chaveAnexo = (link, prefixo, id) => `a${crypto.createHash('sha256').update(`${link.hash}|${prefixo}${id}`).digest('hex').slice(0, 16)}`;

/** Anexos das solicitações de serviço da cotação marcados para o fornecedor (sem o conteúdo), com a chave opaca. */
async function anexosDoFornecedor(k, link) {
	const ids = [...new Set((k.servicos || []).flatMap((x) => x.solicitacoes || []))];
	if (!ids.length) return [];
	const linhas = await consultar(`SELECT a.ID id, a.SOLICITACAO solicitacao, a.NOME_ORIGINAL nome, a.TAMANHO tamanho, ss.SERVICO servico
		FROM ${P()}_principal.solic_servico_anexo a JOIN ${P()}_principal.solic_servico ss ON ss.CODIGO = a.SOLICITACAO
		WHERE a.SOLICITACAO IN (:ids) AND a.ENVIAR_FORNECEDOR = 'S' ORDER BY a.ID`, { ids });
	const chaves = new Map(servicosComChave(k, link).map((x) => [x.servico, x.chave]));
	return linhas.map((a) => ({
		chave: chaveAnexo(link, 'A', a.id), tabela: 'solic_servico_anexo',
		id: Number(a.id), nome: a.nome, tamanho: Number(a.tamanho) || 0, servico: chaves.get(Number(a.servico)) || null,
	}));
}

/**
 * Anexos dos itens sem cadastro abertos que o fornecedor pode baixar: os do comprador e das solicitações juntadas marcados
 * "enviar ao fornecedor" e os que ele mesmo enviou (`proprio`, pode apagar). Os de outros fornecedores nunca aparecem.
 */
function anexosSemCadastro(k, link) {
	const lista = [];
	for (const i of semCadastroComChave(k, link)) {
		for (const a of i.anexos || []) {
			const proprio = a.enviado_por === 'fornecedor' && Number(a.fornecedor) === Number(link.fornecedor);
			if (a.enviado_por === 'fornecedor' && !proprio) continue;
			if (!proprio && a.enviar_fornecedor !== 'S') continue;
			// 'A' = anexo de solicitação de serviço (mesma chave de anexosDoFornecedor); os da tabela nova com prefixo próprio
			const prefixo = { item: 'AI', solicitacao: 'AN', solicitacao_servico: 'A' }[a.origem];
			lista.push({
				chave: chaveAnexo(link, prefixo, a.id), tabela: a.origem === 'solicitacao_servico' ? 'solic_servico_anexo' : 'compra_sem_cadastro_anexo',
				id: a.id, nome: a.nome, tamanho: a.tamanho, item: i.chave, proprio, item_id: i.id,
			});
		}
	}
	return lista;
}

/** POST /cotacao_publica/conferir — só diz se o link vale (a página do front abre ou responde 404). */
async function conferir(req, res) {
	try {
		const link = await linkDaRequisicao(req, res);
		if (link) res.status(204).send();
	} catch (erro) {
		erroServidor(res, erro, 'conferir');
	}
}

/** POST /cotacao_publica/abrir — dados da página do fornecedor (só a própria cotação e a própria resposta). */
async function abrir(req, res) {
	try {
		const link = await linkDaRequisicao(req, res);
		if (!link) return;
		const k = await c.carregar(link.cotacao);
		const f = k && k.fornecedores.find((x) => x.fornecedor === link.fornecedor);
		if (!k || !f) return naoEncontrado(res);
		await registrarAcesso(req, link, 'V');

		const p = `${P()}_principal`;
		const [respostaItens, respostaServicos, anexos, [comprador], empresa, regras] = await Promise.all([
			consultar(`SELECT COD_PROD_SERV produto, DISPONIVEL disponivel, PRECO preco, DESCONTO desconto, PERC_IPI perc_ipi, PRAZO_ENTREGA_DIAS prazo_entrega_dias,
				MARCA marca, CODIGO_FORNECEDOR codigo_fornecedor, OBSERVACAO observacao
				FROM ${p}.cotacao_resposta_item WHERE COTACAO = :cotacao AND FORNECEDOR = :fornecedor AND PROD_SERV = 'P'`, { cotacao: k.codigo, fornecedor: f.fornecedor }),
			consultar(`SELECT COD_PROD_SERV servico, DISPONIVEL disponivel, PRECO preco, DESCONTO desconto, PRAZO_ENTREGA_DIAS prazo_entrega_dias, OBSERVACAO observacao
				FROM ${p}.cotacao_resposta_item WHERE COTACAO = :cotacao AND FORNECEDOR = :fornecedor AND PROD_SERV = 'S'`, { cotacao: k.codigo, fornecedor: f.fornecedor }),
			anexosDoFornecedor(k, link),
			k.comprador_codigo ? consultar(`SELECT COALESCE(NULLIF(TRIM(NOME), ''), APELIDO) nome, TRIM(EMAIL) email, TRIM(CELULAR) celular, TRIM(TELEFONE) telefone
				FROM ${P()}_publico.cad_vend WHERE CODIGO = :codigo`, { codigo: k.comprador_codigo }) : Promise.resolve([]),
			empresaDaCotacao(k.filial),
			c.regrasDaEmpresa(k.filial),
		]);
		const porProduto = new Map(respostaItens.map((r) => [Number(r.produto), r]));
		// Código do produto no fornecedor (do cadastro, for_prod) quando ele ainda não informou o dele
		const doCadastro = new Map(k.ofertas.filter((o) => o.fornecedor === f.fornecedor).map((o) => [o.produto, o.codigo_fornecedor]));
		const itens = itensComChave(k, link);
		const servicos = servicosComChave(k, link);
		const porServico = new Map(respostaServicos.map((x) => [Number(x.servico), x]));
		const semCadastro = semCadastroComChave(k, link);
		const anexosItens = anexosSemCadastro(k, link);
		// Ofertas dele nos itens sem cadastro (também o rascunho, que não vai para o mapa)
		const ofertasSemCadastro = await consultar(`SELECT ITEM item, DISPONIVEL disponivel, VALOR preco, DESCONTO desconto, PERC_IPI perc_ipi, PRAZO_ENTREGA_DIAS prazo_entrega_dias,
			MARCA marca, MODELO modelo, DESCRICAO_OFERTA descricao_oferta, CODIGO_FORNECEDOR codigo_fornecedor, OBSERVACAO observacao
			FROM ${p}.cotacao_item_sem_cadastro_valor WHERE COTACAO = :cotacao AND FORNECEDOR = :fornecedor`, { cotacao: k.codigo, fornecedor: f.fornecedor });
		const porSemCadastro = new Map(ofertasSemCadastro.map((x) => [Number(x.item), x]));
		const r = f.resposta;
		const emailComprador = comprador ? String(comprador.email || '').split(/[;,\s]+/)[0] : '';
		res.set('Cache-Control', 'no-store');
		res.json({
			empresa: { nome: empresa.nome, cidade: empresa.cidade, uf: empresa.uf, telefone: empresa.telefone, logo: empresa.logo },
			comprador: comprador ? {
				nome: textoValido(comprador.nome), email: linkCalc.EMAIL_VALIDO.test(emailComprador) ? emailComprador : '',
				telefone: telefoneValido(comprador.celular) || telefoneValido(comprador.telefone),
			} : null,
			fornecedor: { nome: f.nome },
			cotacao: {
				numero: k.codigo, data: k.data_cadastro, prazo_resposta: k.prazo_resposta || null, mensagem: k.mensagem_fornecedor || '',
				casas_quantidade: regras.decimais_quantidade, casas_preco: Math.max(2, Math.min(regras.decimais_unitario, 6)),
			},
			itens: itens.map((i) => ({
				item: i.chave, descricao: i.descricao, unidade: i.unidade, quantidade: i.quantidade, data_desejada: i.data_previsao || null,
				referencia: [i.num_fabricante, i.num_original].filter(Boolean).join(' / '),
				codigo_fornecedor: doCadastro.get(i.produto) || '',
			})),
			servicos: servicos.map((i) => ({
				item: i.chave, descricao: i.descricao, unidade: i.unidade || '', quantidade: i.quantidade, data_desejada: i.data_desejada || null,
				escopo: i.escopo || '', local_execucao: i.local_execucao || '',
			})),
			// Itens sem cadastro: o fornecedor diz o que oferece (marca, modelo, descrição da oferta) e pode anexar foto/ficha
			itens_sem_cadastro: semCadastro.map((i) => ({
				item: i.chave, tipo: i.tipo === 'S' ? 'servico' : 'produto', descricao: i.descricao, especificacao: i.especificacao || '', unidade: i.unidade,
				quantidade: i.quantidade, data_desejada: i.data_previsao || null,
			})),
			anexos: [
				...anexos.map((a) => ({ anexo: a.chave, nome: a.nome, tamanho: a.tamanho, servico: a.servico })),
				...anexosItens.map((a) => ({ anexo: a.chave, nome: a.nome, tamanho: a.tamanho, item: a.item, enviado_por_voce: a.proprio })),
			],
			anexo_limites: { tamanho_maximo: semCadastroRegras.MAX_ANEXO, por_item: semCadastroRegras.LIMITE_ANEXOS, tipos: Object.keys(semCadastroRegras.TIPOS_ANEXO_FORNECEDOR) },
			resposta: {
				situacao: link.situacao === 'N' || link.situacao === 'E' ? 'V' : link.situacao,
				enviada_em: ['C', 'D'].includes(link.situacao) ? link.respondido_em : null,
				// C = registrada pelo comprador (ex.: por telefone); F = pelo próprio fornecedor
				enviada_por: ['C', 'D'].includes(link.situacao) ? (link.respondido_por === 'C' ? 'comprador' : 'fornecedor') : null,
				alterada_em: r.alterado_em || null,
				contato_nome: r.contato_nome || '', contato_telefone: r.contato_telefone || '', contato_email: r.contato_email || '',
				prazos_dias: r.prazos_dias || '', condicao_pagamento: r.condicao_pagamento || '', tipo_frete: r.tipo_frete || '',
				valor_frete: numero(r.valor_frete), validade_proposta: r.validade_proposta || '', prazo_entrega_dias: numero(r.prazo_entrega_dias),
				observacao: r.observacao || '', motivo_recusa: r.motivo_recusa || '',
				itens: itens.filter((i) => porProduto.has(i.produto)).map((i) => {
					const x = porProduto.get(i.produto);
					return {
						item: i.chave, disponivel: x.disponivel === 'N' ? 'N' : 'S', preco: numero(x.preco), desconto: numero(x.desconto), perc_ipi: numero(x.perc_ipi),
						prazo_entrega_dias: numero(x.prazo_entrega_dias), marca: x.marca || '', codigo_fornecedor: x.codigo_fornecedor || '', observacao: x.observacao || '',
					};
				}),
				servicos: servicos.filter((i) => porServico.has(i.servico)).map((i) => {
					const x = porServico.get(i.servico);
					return {
						item: i.chave, disponivel: x.disponivel === 'N' ? 'N' : 'S', preco: numero(x.preco), desconto: numero(x.desconto),
						prazo_entrega_dias: numero(x.prazo_entrega_dias), observacao: x.observacao || '',
					};
				}),
				itens_sem_cadastro: semCadastro.filter((i) => porSemCadastro.has(i.id)).map((i) => {
					const x = porSemCadastro.get(i.id);
					return {
						item: i.chave, disponivel: x.disponivel === 'N' ? 'N' : 'S', preco: numero(x.preco), desconto: numero(x.desconto), perc_ipi: numero(x.perc_ipi),
						prazo_entrega_dias: numero(x.prazo_entrega_dias), marca: x.marca || '', modelo: x.modelo || '', descricao_oferta: x.descricao_oferta || '',
						codigo_fornecedor: x.codigo_fornecedor || '', observacao: x.observacao || '',
					};
				}),
			},
			limites: linkCalc.LIMITES,
		});
	} catch (erro) {
		erroServidor(res, erro, 'abrir');
	}
}

/* ---------- Gravação ---------- */

/**
 * Converte a resposta da página (itens pela chave opaca) para o formato de lerResposta (itens pelo produto).
 * Chave que não é desta cotação/link vira erro.
 */
function respostaPorProduto(corpo, itens, servicos = [], semCadastro = []) {
	const b = corpo && typeof corpo === 'object' ? corpo : {};
	const porChave = new Map(itens.map((i) => [i.chave, i]));
	const erros = [];
	const lista = Array.isArray(b.itens) ? b.itens.slice(0, itens.length + 1) : [];
	const convertidos = [];
	for (const i of lista) {
		const item = porChave.get(String((i && i.item) || ''));
		if (!item) { erros.push('A cotação foi alterada pelo comprador. Recarregue a página.'); break; }
		convertidos.push({ ...i, produto: item.produto });
	}
	const porChaveServico = new Map(servicos.map((i) => [i.chave, i]));
	const listaS = Array.isArray(b.servicos) ? b.servicos.slice(0, servicos.length + 1) : [];
	const convertidosS = [];
	for (const i of listaS) {
		const item = porChaveServico.get(String((i && i.item) || ''));
		if (!item) { if (!erros.length) erros.push('A cotação foi alterada pelo comprador. Recarregue a página.'); break; }
		convertidosS.push({ ...i, servico: item.servico });
	}
	const porChaveN = new Map(semCadastro.map((i) => [i.chave, i]));
	const listaN = Array.isArray(b.itens_sem_cadastro) ? b.itens_sem_cadastro.slice(0, semCadastro.length + 1) : [];
	const convertidosN = [];
	for (const i of listaN) {
		const item = porChaveN.get(String((i && i.item) || ''));
		if (!item) { if (!erros.length) erros.push('A cotação foi alterada pelo comprador. Recarregue a página.'); break; }
		convertidosN.push({ ...i, id: item.id });
	}
	return { erros, corpo: { ...b, itens: convertidos, servicos: convertidosS, itens_sem_cadastro: convertidosN, recusou: false } };
}

/** Lê e valida a resposta enviada pela página; responde 422 e devolve null se houver problema. */
function lerRespostaPublica(req, res, k, link, { completa }) {
	const itens = itensComChave(k, link);
	const servicos = servicosComChave(k, link);
	const semCadastro = semCadastroComChave(k, link);
	const conv = respostaPorProduto(req.body && req.body.resposta, itens, servicos, semCadastro);
	if (conv.erros.length) { res.status(409).json({ message: conv.erros[0], recarregar: true }); return null; }
	const resposta = linkCalc.lerResposta(conv.corpo, itens.map((i) => ({ produto: i.produto, descricao: i.descricao, rotulo: i.rotulo })), {
		hoje: agora().data, servicos: servicos.map((i) => ({ servico: i.servico, descricao: i.descricao, rotulo: i.rotulo })),
		semCadastro: semCadastro.map((i) => ({ id: i.id, tipo: i.tipo, descricao: i.descricao, rotulo: i.rotulo })),
	});
	const erros = [...resposta.erros];
	if (completa && !erros.length) erros.push(...linkCalc.pendenciasEnvio(resposta, itens, servicos, semCadastro.map((i) => ({ id: i.id, rotulo: i.rotulo }))));
	if (erros.length) { res.status(422).json({ message: 'Revise a proposta.', erros }); return null; }
	return resposta;
}

/** Dentro da transação: o link continua o mesmo e válido (outra aba/comprador pode ter revogado). */
const conferirNaTransacao = (link) => async (transaction) => {
	const [r] = await consultar(`SELECT TOKEN_HASH h, LINK_REVOGADO_EM rv, SITUACAO s FROM ${P()}_principal.cotacao_fornecedor_resposta WHERE ID = :id FOR UPDATE`, { id: link.id }, transaction);
	if (!r || !linkCalc.mesmoHash(r.h, link.hash) || r.rv || r.s === 'X') throw Object.assign(new Error('link'), { status: 404 });
};

/** Prepara o req para a auditoria: sem usuário do sistema, autor "Fornecedor (link)" e origem própria. */
function autorFornecedor(req) {
	req.userId = 0;
	req._apelidoAuditoria = 'Fornecedor (link)';
	req.origemAuditoria = 'LINK_FORNECEDOR';
}

async function avisarComprador(k, link, f, { titulo, mensagem, conferirTodos = true }) {
	const destinos = [...new Set([Number(k.comprador_codigo) || 0, Number(link.criado_por) || 0].filter((x) => x > 0))];
	for (const usuario of destinos) {
		try {
			await notificacao.criar(usuario, {
				tipo: 'COTACAO', titulo, mensagem, link: `purchase/quotations/view/${k.codigo}`, registroTabela: 'cad_cota', registroId: k.codigo,
			});
		} catch (erro) {
			console.error('[Cotação pública] aviso ao comprador:', erro.message);
		}
	}
	// Todos responderam (ou recusaram): mais um aviso, só quando esta resposta foi a que faltava
	if (!conferirTodos) return;
	try {
		const [t] = await consultar(`SELECT COUNT(*) n, SUM(r.SITUACAO IN ('C', 'D')) respondidos FROM ${P()}_principal.for_cota fc
			LEFT JOIN ${P()}_principal.cotacao_fornecedor_resposta r ON r.COTACAO = fc.COTACAO AND r.FORNECEDOR = fc.FORNECEDOR WHERE fc.COTACAO = :codigo`, { codigo: k.codigo });
		if (t && Number(t.n) > 1 && Number(t.respondidos) === Number(t.n)) {
			for (const usuario of destinos) {
				await notificacao.criar(usuario, {
					tipo: 'COTACAO', titulo: `Cotação ${k.codigo}: todos os fornecedores responderam`,
					mensagem: `Os ${t.n} fornecedores da cotação ${k.codigo} já responderam. Abra o mapa comparativo para escolher os preços.`,
					link: `purchase/quotations/view/${k.codigo}`, registroTabela: 'cad_cota', registroId: k.codigo,
				}).catch(() => {});
			}
		}
	} catch (erro) { /* aviso extra: não interrompe */ }
}

async function carregarParaGravar(req, res) {
	const link = await linkDaRequisicao(req, res);
	if (!link) return null;
	if (!limites.gravacoesPorLink.consumir(link.hash)) { muitasTentativas(res, limites.gravacoesPorLink.segundosRestantes(link.hash)); return null; }
	const k = await c.carregar(link.cotacao);
	const f = k && k.fornecedores.find((x) => x.fornecedor === link.fornecedor);
	if (!k || !f) { naoEncontrado(res); return null; }
	return { link, k, f };
}

function erroGravacao(res, erro, onde) {
	if (erro && erro.status === 404) return naoEncontrado(res);
	if (erro && erro.status === 409) return naoEncontrado(res);
	return erroServidor(res, erro, onde);
}

/** POST /cotacao_publica/rascunho — salva sem enviar (o comprador vê "rascunho"; os preços não vão para o mapa). */
async function rascunho(req, res) {
	try {
		const x = await carregarParaGravar(req, res);
		if (!x) return;
		const { link, k, f } = x;
		if (['C', 'D'].includes(link.situacao)) {
			return res.status(409).json({ message: 'Sua resposta já foi enviada. Para mudar, ajuste os campos e use "Enviar correção".', enviada: true });
		}
		const resposta = lerRespostaPublica(req, res, k, link, { completa: false });
		if (!resposta) return;
		await acoes.gravarRespostaFornecedor(k, f.fornecedor, resposta, { situacao: 'R', copiarValorCota: false, conferir: conferirNaTransacao(link) });
		await registrarAcesso(req, link, 'R');
		res.json({ message: 'Rascunho salvo.', salvo_em: agora().dataHora.slice(0, 16) });
	} catch (erro) {
		erroGravacao(res, erro, 'rascunho');
	}
}

/** POST /cotacao_publica/enviar — envia (ou corrige) a proposta: vai para o mapa do comprador. */
async function enviar(req, res) {
	try {
		const x = await carregarParaGravar(req, res);
		if (!x) return;
		const { link, k, f } = x;
		const resposta = lerRespostaPublica(req, res, k, link, { completa: true });
		if (!resposta) return;
		const correcao = link.situacao === 'C' && link.respondido_por === 'F';
		const t = agora().dataHora;
		await acoes.gravarRespostaFornecedor(k, f.fornecedor, resposta, {
			situacao: 'C', respondidoPor: 'F', usuario: 0, respondidoEm: correcao && link.respondido_em ? link.respondido_em : t,
			conferir: conferirNaTransacao(link),
		});
		await registrarAcesso(req, link, 'E');
		autorFornecedor(req);
		await acoes.registrarLogResposta(req, k, f, resposta, 'C',
			`${correcao ? 'proposta corrigida' : 'proposta enviada'} por Fornecedor ${f.fornecedor} - ${f.nome} (link)`);
		const cotados = resposta.itens.filter((i) => i.preco > 0).length + (resposta.servicos || []).filter((i) => i.preco > 0).length
			+ (resposta.semCadastro || []).filter((i) => i.preco > 0).length;
		const totalItens = k.itens.length + (k.servicos || []).length + (k.pendentes_cadastro || 0);
		await avisarComprador(k, link, f, {
			titulo: `Cotação ${k.codigo}: ${f.nome} ${correcao ? 'corrigiu a proposta' : 'enviou a proposta'}`,
			mensagem: `${f.nome} ${correcao ? 'corrigiu a proposta' : 'respondeu'} pelo link: ${cotados} de ${totalItens} ${totalItens === 1 ? 'item cotado' : 'itens cotados'}.`,
			conferirTodos: !['C', 'D'].includes(link.situacao),
		});
		res.json({ message: correcao ? 'Correção enviada. O comprador já recebeu a proposta atualizada.' : 'Proposta enviada. Obrigado!', enviada_em: t.slice(0, 16), situacao: 'C' });
	} catch (erro) {
		erroGravacao(res, erro, 'enviar');
	}
}

/** POST /cotacao_publica/recusar — { motivo, contato_nome } — o fornecedor não vai cotar. */
async function recusar(req, res) {
	try {
		const x = await carregarParaGravar(req, res);
		if (!x) return;
		const { link, k, f } = x;
		const b = req.body || {};
		const motivo = String(b.motivo ?? '').trim();
		const nome = String(b.contato_nome ?? '').trim();
		const erros = [];
		if (motivo.length > linkCalc.LIMITES.motivo) erros.push(`Motivo: até ${linkCalc.LIMITES.motivo} caracteres.`);
		if (nome.length > linkCalc.LIMITES.contato) erros.push(`Seu nome: até ${linkCalc.LIMITES.contato} caracteres.`);
		if (erros.length) return res.status(422).json({ message: 'Revise a recusa.', erros });
		// Mantém o que já estava (contato, prazos...) e zera os preços: o item sai do mapa
		const r = f.resposta;
		const itensAtuais = k.ofertas.filter((o) => o.fornecedor === f.fornecedor && o.tipo !== 'S' && !o.sem_cadastro);
		const servicosAtuais = k.ofertas.filter((o) => o.fornecedor === f.fornecedor && o.tipo === 'S' && !o.sem_cadastro);
		const semCadastroAtuais = k.ofertas.filter((o) => o.fornecedor === f.fornecedor && o.sem_cadastro);
		const resposta = linkCalc.lerResposta({
			contato_nome: nome || r.contato_nome, prazos_dias: r.prazos_dias, condicao_pagamento: r.condicao_pagamento, tipo_frete: r.tipo_frete,
			valor_frete: r.valor_frete, prazo_entrega_dias: r.prazo_entrega_dias, observacao: r.observacao, recusou: true, motivo_recusa: motivo,
			itens: itensAtuais.map((o) => ({ produto: o.produto, disponivel: o.disponivel, marca: o.marca, codigo_fornecedor: o.codigo_fornecedor, observacao: o.observacao,
				perc_ipi: o.perc_ipi, prazo_entrega_dias: o.prazo_entrega_dias })),
			servicos: servicosAtuais.map((o) => ({ servico: o.servico, disponivel: o.disponivel, observacao: o.observacao, prazo_entrega_dias: o.prazo_entrega_dias })),
			// Todos os itens sem cadastro abertos (também o rascunho, que não está no mapa): o preço zera e o que já havia fica
			itens_sem_cadastro: (k.itens_sem_cadastro || []).filter((i) => i.situacao === 'A').map((i) => {
				const o = semCadastroAtuais.find((x) => x.sem_cadastro === i.id) || {};
				return { id: i.id, disponivel: o.disponivel || 'S', marca: o.marca, modelo: o.modelo, descricao_oferta: o.descricao_oferta,
					codigo_fornecedor: o.codigo_fornecedor, observacao: o.observacao, perc_ipi: o.perc_ipi, prazo_entrega_dias: o.prazo_entrega_dias };
			}),
		}, k.itens, { servicos: k.servicos, semCadastro: (k.itens_sem_cadastro || []).filter((i) => i.situacao === 'A').map((i) => ({ id: i.id, tipo: i.tipo, descricao: i.descricao })) });
		if (resposta.erros.length) return res.status(422).json({ message: 'Revise a recusa.', erros: resposta.erros });
		const t = agora().dataHora;
		await acoes.gravarRespostaFornecedor(k, f.fornecedor, resposta, { situacao: 'D', respondidoPor: 'F', usuario: 0, respondidoEm: t, conferir: conferirNaTransacao(link) });
		await registrarAcesso(req, link, 'D');
		autorFornecedor(req);
		await acoes.registrarLogResposta(req, k, f, resposta, 'D', `cotação recusada por Fornecedor ${f.fornecedor} - ${f.nome} (link)`);
		await avisarComprador(k, link, f, {
			titulo: `Cotação ${k.codigo}: ${f.nome} recusou`,
			mensagem: `${f.nome} recusou a cotação ${k.codigo} pelo link${motivo ? `: ${motivo}` : '.'}`,
			conferirTodos: !['C', 'D'].includes(link.situacao),
		});
		res.json({ message: 'Recusa registrada. Obrigado por avisar.', situacao: 'D', enviada_em: t.slice(0, 16) });
	} catch (erro) {
		erroGravacao(res, erro, 'recusar');
	}
}

/** POST /cotacao_publica/anexo — { token, anexo } — arquivo de solicitação de serviço marcado para o fornecedor (base64). */
async function anexo(req, res) {
	try {
		const link = await linkDaRequisicao(req, res);
		if (!link) return;
		const k = await c.carregar(link.cotacao);
		if (!k || !k.fornecedores.some((x) => x.fornecedor === link.fornecedor)) return naoEncontrado(res);
		const pedido = String((req.body && req.body.anexo) || '');
		const a = [...(await anexosDoFornecedor(k, link)), ...anexosSemCadastro(k, link)].find((x) => x.chave === pedido);
		// Link válido, só o anexo saiu (desmarcado ou apagado): 410, para a página avisar sem tratar como link inválido
		const sumiu = () => res.status(410).json({ message: 'Este anexo não está mais disponível. Recarregue a página ou fale com o comprador.' });
		if (!a) return sumiu();
		const [arq] = a.tabela === 'compra_sem_cadastro_anexo'
			? await consultar(`SELECT NOME_ORIGINAL nome, TIPO tipo, CONTEUDO conteudo FROM ${P()}_principal.compra_sem_cadastro_anexo WHERE ID = :id`, { id: a.id })
			: await consultar(`SELECT NOME_ORIGINAL nome, TIPO tipo, CONTEUDO conteudo FROM ${P()}_principal.solic_servico_anexo WHERE ID = :id AND ENVIAR_FORNECEDOR = 'S'`, { id: a.id });
		if (!arq) return sumiu();
		res.set('Cache-Control', 'no-store');
		res.json({ nome: arq.nome, tipo: arq.tipo || 'application/octet-stream', conteudo: Buffer.from(arq.conteudo || []).toString('base64') });
	} catch (erro) {
		erroServidor(res, erro, 'anexo');
	}
}

/**
 * POST /cotacao_publica/anexo_enviar — { token, item, anexo: { nome, conteudo (base64) } } — foto ou ficha técnica do
 * fornecedor para um item sem cadastro aberto (chave opaca do item). Até 5 por item e fornecedor, JPG/PNG/WEBP/GIF/PDF
 * de até 5 MB (o conteúdo é conferido). Avisa o comprador no sino.
 */
async function anexoEnviar(req, res) {
	try {
		const x = await carregarParaGravar(req, res);
		if (!x) return;
		const { link, k, f } = x;
		const item = semCadastroComChave(k, link).find((i) => i.chave === String((req.body && req.body.item) || ''));
		if (!item) return res.status(409).json({ message: 'Este item não está mais na cotação (o comprador já o cadastrou ou retirou). Recarregue a página.', recarregar: true });
		const meus = (item.anexos || []).filter((a) => a.enviado_por === 'fornecedor' && Number(a.fornecedor) === f.fornecedor);
		if (meus.length >= semCadastroRegras.LIMITE_ANEXOS) return res.status(422).json({ message: `Você já enviou ${semCadastroRegras.LIMITE_ANEXOS} arquivos para este item. Apague um para enviar outro.` });
		const r = semCadastroRegras.lerAnexo(req.body && req.body.anexo, { fornecedor: true });
		if (r.erro) return res.status(422).json({ message: r.erro, erros: [r.erro] });
		const t = agora().dataHora;
		let id = 0;
		await db_principal.transaction(async (transaction) => {
			await conferirNaTransacao(link)(transaction);
			const [it] = await consultar(`SELECT SITUACAO s FROM ${P()}_principal.cotacao_item_sem_cadastro WHERE ID = :id AND COTACAO = :cotacao FOR UPDATE`, { id: item.id, cotacao: k.codigo }, transaction);
			if (!it || it.s !== 'A') throw Object.assign(new Error('item'), { status: 409 });
			[id] = await db_principal.query(`INSERT INTO ${P()}_principal.compra_sem_cadastro_anexo (ORIGEM, ORIGEM_ID, ENVIADO_POR, FORNECEDOR, NOME_ORIGINAL, TIPO, TAMANHO, CONTEUDO,
				ENVIAR_FORNECEDOR, CRIADO_POR, CRIADO_EM) VALUES ('I', :item, 'F', :fornecedor, :nome, :tipo, :tamanho, :conteudo, 'N', 0, :t)`,
			{ replacements: { item: item.id, fornecedor: f.fornecedor, nome: r.anexo.nome, tipo: r.anexo.tipo, tamanho: r.anexo.tamanho, conteudo: r.anexo.conteudo, t }, transaction, type: require('sequelize').QueryTypes.INSERT });
		});
		await registrarAcesso(req, link, 'A');
		autorFornecedor(req);
		await auditoria.registrar(req, {
			...semCadastroCtrl.LOG_ITEM, registroId: item.id, acao: 'A', descricao: `anexo enviado por Fornecedor ${f.fornecedor} - ${f.nome} (link) para "${item.descricao}"`.slice(0, 200),
			antes: { anexo: '' }, depois: { anexo: r.anexo.nome },
		}).catch((e) => console.error('[Cotação pública] auditoria do anexo:', e.message));
		await avisarComprador(k, link, f, {
			titulo: `Cotação ${k.codigo}: ${f.nome} enviou um arquivo`, mensagem: `${f.nome} anexou ${r.anexo.nome} ao item sem cadastro "${item.descricao}".`, conferirTodos: false,
		});
		res.status(201).json({ message: `Arquivo ${r.anexo.nome} enviado.`, anexo: chaveAnexo(link, 'AI', Number(id)), nome: r.anexo.nome, tamanho: r.anexo.tamanho, item: item.chave });
	} catch (erro) {
		if (erro && erro.status === 409 && erro.message === 'item') return res.status(409).json({ message: 'Este item não está mais na cotação. Recarregue a página.', recarregar: true });
		erroGravacao(res, erro, 'anexo_enviar');
	}
}

/** POST /cotacao_publica/anexo_excluir — { token, anexo } — apaga um arquivo que o próprio fornecedor enviou. */
async function anexoExcluir(req, res) {
	try {
		const x = await carregarParaGravar(req, res);
		if (!x) return;
		const { link, k, f } = x;
		const a = anexosSemCadastro(k, link).find((y) => y.chave === String((req.body && req.body.anexo) || '') && y.proprio);
		if (!a) return res.status(410).json({ message: 'Este arquivo não está mais disponível. Recarregue a página.' });
		await executar(`DELETE FROM ${P()}_principal.compra_sem_cadastro_anexo WHERE ID = :id AND ORIGEM = 'I' AND ENVIADO_POR = 'F' AND FORNECEDOR = :fornecedor`,
			{ id: a.id, fornecedor: f.fornecedor });
		autorFornecedor(req);
		await auditoria.registrar(req, {
			...semCadastroCtrl.LOG_ITEM, registroId: a.item_id, acao: 'A', descricao: `anexo apagado por Fornecedor ${f.fornecedor} - ${f.nome} (link)`.slice(0, 200),
			antes: { anexo: a.nome }, depois: { anexo: '' },
		}).catch((e) => console.error('[Cotação pública] auditoria do anexo:', e.message));
		res.json({ message: `Arquivo ${a.nome} apagado.` });
	} catch (erro) {
		erroGravacao(res, erro, 'anexo_excluir');
	}
}

module.exports = { chaveFront, limitePorIp, conferir, abrir, rascunho, enviar, recusar, anexo, anexoEnviar, anexoExcluir, localizar, limites, MENSAGEM_INVALIDO };
