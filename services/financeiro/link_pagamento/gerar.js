const b = require('../baixa/banco');
const db_principal = require('../../../databases/sq_principal');
const bancoEmpresa = require('../../../utils/banco_empresa');
const { QueryTypes } = require('sequelize');
const calculo = require('./calculo');
const gateway = require('./gateway');
const pix = require('./pix_sicredi');
const bbpay = require('./bbpay');
const efetivacao = require('./efetivacao');
const { ErroLink, T, STATUS_ABERTOS, texto, n, lerLink, temColuna } = require('./comum');

/*
 * Geração do link de pagamento de um título (Recebimentos) ou de um orçamento/pedido (Vendas): uFrmIncreazy.pas,
 * uLinkPagamentoAgrupado.pas, uLinkPagamentoOrcamento.pas e uLinkPagamentoPixSicredi.pas do desktop.
 *
 *   contexto()      o que a janela mostra: cliente, valor, formas de pagamento, PIX Sicredi, link aguardando e o que impede
 *   titulosAbertos()títulos do mesmo cliente e empresa que podem entrar no mesmo link
 *   configurar()    contas do agrupamento, sem gravar (desmembrar ou baixa direta)
 *   gerar()         cria o link no XKEY Pagamentos ou no BB Pay, ou a cobrança no Sicredi, e grava tudo numa transação
 *
 * Tipo de recebimento do link: o do título, se tem o link marcado; senão o primeiro da empresa. No orçamento é o "tipo de
 * recebimento do crédito" da configuração da integração. O BB Pay cobra um título por link (sem agrupamento nem orçamento,
 * como no desktop: uFrmBBpay.pas) e usa o tipo de recebimento marcado no cartão "BB Pay".
 *
 * Diferenças em relação ao desktop (correções):
 *   - um título com link aguardando (sozinho ou com outros) não entra em outro link;
 *   - link vencido é conferido na hora: se foi cancelado, o novo é gerado sem passo a mais;
 *   - a integração vale por empresa (não usa a configuração de outra);
 *   - sem data de nascimento o link do gateway não é criado: a janela pede o dado (o desktop mandava 30/12/1899);
 *   - o link e o agrupamento são gravados juntos; se a gravação falhar, a mensagem traz o endereço do link já criado;
 *   - duas gerações ao mesmo tempo para o mesmo cliente esperam uma pela outra (trava nomeada).
 */

const METODOS = ['PIX', 'BOLETO', 'DEBITO', 'CREDITO'];
const NOMES_METODOS = { PIX: 'PIX', BOLETO: 'Boleto', DEBITO: 'Cartão de débito', CREDITO: 'Cartão de crédito' };
const EXPIRACAO_PADRAO = 3600;
const soDigitos = (v) => String(v ?? '').replace(/\D/g, '');
const hoje = () => b.agora().data;

// ------------------------------------------------------------------------------------------ configuração

const CAMPOS_TIPO = `CODIGO AS codigo, TRIM(NOME) AS nome, IFNULL(INCREAZY_PIX, 'N') AS pix, IFNULL(INCREAZY_BOLETO, 'N') AS boleto, IFNULL(INCREAZY_DEBITO, 'N') AS debito,
	IFNULL(INCREAZY_CREDITO, 'N') AS credito, IFNULL(INCREAZY_PARCELAS, 1) AS parcelas, IFNULL(INCREAZY_VALIDADE, 0) AS validade, IFNULL(INCREAZY_DIAS_MINUTOS, 'DIA') AS unidade`;

function lerTipo(l) {
	if (!l) return null;
	return {
		codigo: n(l.codigo), nome: texto(l.nome), metodos: METODOS.filter((m) => l[m.toLowerCase()] === 'S'), parcelas: Math.max(n(l.parcelas), 1),
		validade: n(l.validade), unidade: l.unidade === 'MINUTO' ? 'MINUTO' : 'DIA',
	};
}

/** Tipo de recebimento marcado para o link: o do título, senão o primeiro da empresa (getTipoRecebimentoLink). */
async function tipoDoLink(tipoTitulo, empresa) {
	const [l] = await b.consultar(`SELECT ${CAMPOS_TIPO} FROM ${b.FIN()}.tip_rece WHERE INCREAZY = 'S' AND IFNULL(ATIVO, 'S') <> 'N' AND (CODIGO = :tipo OR FILIAL = :filial)
		ORDER BY (CODIGO = :tipo) DESC, CODIGO LIMIT 1`, { tipo: n(tipoTitulo), filial: n(empresa) }).catch(() => []);
	return lerTipo(l);
}

/** Tipo de recebimento com o PIX Sicredi ligado, ou null (base sem as colunas do PIX Sicredi: null). */
async function tipoDoPix(tipoTitulo, empresa) {
	const [l] = await b.consultar(`SELECT CODIGO AS codigo, TRIM(NOME) AS nome, PIX_SICREDI_CHAVE_PIX AS chave, PIX_SICREDI_NOME_RECEBEDOR AS recebedor,
			PIX_SICREDI_CIDADE_RECEBEDOR AS cidade, IFNULL(PIX_SICREDI_EXPIRACAO, 0) AS expiracao
		FROM ${b.FIN()}.tip_rece WHERE PIX_SICREDI_ATIVO = 'S' AND IFNULL(ATIVO, 'S') <> 'N' AND (CODIGO = :tipo OR FILIAL = :filial)
		ORDER BY (CODIGO = :tipo) DESC, CODIGO LIMIT 1`, { tipo: n(tipoTitulo), filial: n(empresa) }).catch(() => []);
	if (!l || !(await temColuna('ct_receb_linkpagamento', 'PIX_ID')) || !(await temColuna('conta_receber_pix', 'PIX_TIPO'))) return null;
	return { codigo: n(l.codigo), nome: texto(l.nome), chave: texto(l.chave), recebedor: texto(l.recebedor), cidade: texto(l.cidade), expiracao: n(l.expiracao) || EXPIRACAO_PADRAO };
}

/** Tipo de recebimento marcado para o BB Pay: o do título, senão o primeiro da empresa (null na base sem as colunas). */
async function tipoDoBbpay(tipoTitulo, empresa) {
	const [l] = await b.consultar(`SELECT CODIGO AS codigo, TRIM(NOME) AS nome, IFNULL(BBPAY_PIX, 'N') AS pix, IFNULL(BBPAY_BOLETO, 'N') AS boleto, IFNULL(BBPAY_VALIDADE, 0) AS validade,
			IFNULL(BBPAY_DIAS_MINUTOS, 'DIA') AS unidade, IFNULL(BBPAY_CONVENIO, 0) AS convenio
		FROM ${b.FIN()}.tip_rece WHERE BBPAY = 'S' AND IFNULL(ATIVO, 'S') <> 'N' AND (CODIGO = :tipo OR FILIAL = :filial)
		ORDER BY (CODIGO = :tipo) DESC, CODIGO LIMIT 1`, { tipo: n(tipoTitulo), filial: n(empresa) }).catch(() => []);
	return l ? { ...lerTipo({ ...l, parcelas: 1 }), convenio: n(l.convenio) } : null;
}

/**
 * Empresas em que o link pode ser gerado, para as telas mostrarem (ou não) o item: { gateway, pix, bbpay: [empresas] }.
 */
async function empresasAtivas() {
	const [g, p, bb] = await Promise.all([
		b.consultar(`SELECT DISTINCT i.EMPRESA_ID AS empresa, MAX(IFNULL(i.TIPO_RECEBIMENTO_CREDITO_ORCAMENTO_ID, 0)) AS orcamento
			FROM ${b.PRI()}.integracao_increazy i WHERE i.ATIVOECOMMERCE = 'S' GROUP BY i.EMPRESA_ID`).catch(() => []),
		b.consultar(`SELECT DISTINCT FILIAL AS empresa FROM ${b.FIN()}.tip_rece WHERE PIX_SICREDI_ATIVO = 'S' AND IFNULL(ATIVO, 'S') <> 'N'`).catch(() => []),
		b.consultar(`SELECT DISTINCT EMPRESA_ID AS empresa FROM ${b.PRI()}.integracao_bbpay WHERE ATIVO = 'S'`).catch(() => []),
	]);
	return { gateway: g.map((x) => n(x.empresa)), orcamento: g.filter((x) => n(x.orcamento) > 0).map((x) => n(x.empresa)), pix: p.map((x) => n(x.empresa)), bbpay: bb.map((x) => n(x.empresa)) };
}

/** Como o link do gateway sai nesta empresa: { disponivel, motivo, tipo, parametros }. */
async function gatewayDisponivel(empresa, tipoTitulo, { orcamento = false } = {}) {
	const p = await gateway.parametros(empresa);
	if (!p || p.ativo !== 'S') return { ativo: false, disponivel: false, motivo: 'O MaestriaTech Pagamentos não está ativo para esta empresa.' };
	const negar = (motivo) => ({ ativo: true, disponivel: false, motivo });
	if (!p.url || !p.token) return negar('Falta a URL ou o token do MaestriaTech Pagamentos (Parâmetros e Configurações > Integrações > MaestriaTech Pagamentos).');
	let tipo;
	if (orcamento) {
		if (!(p.tipo_orcamento > 0)) return negar('O tipo de recebimento para crédito de orçamento não está configurado (Parâmetros e Configurações > Integrações > MaestriaTech Pagamentos).');
		const [l] = await b.consultar(`SELECT ${CAMPOS_TIPO} FROM ${b.FIN()}.tip_rece WHERE CODIGO = :c`, { c: p.tipo_orcamento });
		tipo = lerTipo(l);
		if (!tipo) return negar(`O tipo de recebimento ${p.tipo_orcamento}, configurado para o crédito de orçamento, não existe mais.`);
	} else {
		tipo = await tipoDoLink(tipoTitulo, empresa);
		if (!tipo) return negar('Nenhum tipo de recebimento desta empresa está marcado para o link de pagamento (Financeiro > Tipo de Pag./Receb., cartão "Link de pagamento").');
	}
	if (!tipo.metodos.length) return { ...negar(`O tipo de recebimento ${tipo.codigo} - ${tipo.nome} não tem forma de pagamento marcada para o link.`), tipo };
	if (!(tipo.validade > 0)) return { ...negar(`O tipo de recebimento ${tipo.codigo} - ${tipo.nome} está sem a validade do link.`), tipo };
	return { ativo: true, disponivel: true, motivo: '', tipo, parametros: p };
}

/** Como sai o PIX Sicredi: { ativo, disponivel, motivo, tipo, conf }. */
async function pixDisponivel(empresa, tipoTitulo) {
	const tipo = await tipoDoPix(tipoTitulo, empresa);
	if (!tipo) return { ativo: false, disponivel: false, motivo: '' };
	const conf = await pix.configuracao(tipo.codigo);
	if (!conf.ok) return { ativo: true, disponivel: false, motivo: conf.motivo, tipo };
	if (!tipo.chave) return { ativo: true, disponivel: false, motivo: `O tipo de recebimento ${tipo.codigo} - ${tipo.nome} está sem a chave Pix recebedora.`, tipo };
	return { ativo: true, disponivel: true, motivo: '', tipo, conf };
}

/** Como sai o link do BB Pay (só para título): { ativo, disponivel, motivo, tipo, parametros }. */
async function bbpayDisponivel(empresa, tipoTitulo) {
	const p = await bbpay.parametros(empresa);
	if (!p || p.ativo !== 'S') return { ativo: false, disponivel: false, motivo: 'O BB Pay não está ativo para esta empresa.' };
	const negar = (motivo, tipo) => ({ ativo: true, disponivel: false, motivo, tipo });
	if (!(await bbpay.temEstrutura())) return negar('O banco de dados desta empresa ainda não tem as colunas do BB Pay (atualização 4.4.9.4 do MaestriaTech).');
	const incompleta = bbpay.falta(p);
	if (incompleta) return negar(incompleta);
	const tipo = await tipoDoBbpay(tipoTitulo, empresa);
	if (!tipo) return negar('Nenhum tipo de recebimento desta empresa está marcado para o BB Pay (Financeiro > Tipo de Pag./Receb., cartão "BB Pay").');
	const nome = `O tipo de recebimento ${tipo.codigo} - ${tipo.nome}`;
	if (!tipo.metodos.length) return negar(`${nome} não tem forma de pagamento marcada para o BB Pay.`, tipo);
	if (!(tipo.convenio > 0)) return negar(`${nome} está sem o convênio do BB Pay.`, tipo);
	if (!(tipo.validade > 0)) return negar(`${nome} está sem a validade do link do BB Pay.`, tipo);
	return { ativo: true, disponivel: true, motivo: '', tipo, parametros: p };
}

// ----------------------------------------------------------------------------------------- cliente e links

async function lerCliente(codigo) {
	const [c] = await b.consultar(`SELECT CODIGO AS codigo, TRIM(NOME) AS nome, TRIM(CPF) AS documento, TRIM(EMAIL) AS email, TRIM(CELULAR) AS celular,
			DATE_FORMAT(DATA_NASC, '%Y-%m-%d') AS nascimento, TRIM(ENDERECO) AS logradouro, TRIM(NUMERO) AS numero, TRIM(COMPLEMENTO) AS complemento,
			TRIM(BAIRRO) AS bairro, TRIM(CIDADE) AS cidade, TRIM(ESTADO) AS estado, TRIM(CEP) AS cep
		FROM ${b.PUB()}.cad_clie WHERE CODIGO = :c`, { c: n(codigo) });
	if (!c) return null;
	const nascimento = calculo.dataValida(c.nascimento);
	const celular = texto(c.celular);
	return {
		codigo: n(c.codigo), nome: texto(c.nome), documento: soDigitos(c.documento) ? texto(c.documento) : '', email: texto(c.email).split(/[;,\s]+/)[0] || '',
		celular: /[1-9]/.test(soDigitos(celular)) ? celular : '', nascimento: nascimento > '1900-01-01' ? nascimento : '',
		pessoa_fisica: soDigitos(c.documento).length !== 14,
		endereco: { logradouro: c.logradouro, numero: c.numero, complemento: c.complemento, bairro: c.bairro, cidade: c.cidade, estado: c.estado, cep: c.cep },
	};
}

/** Links que prendem os títulos: aguardando pagamento, ou pago e ainda sem baixa. Map título → { id, slug, status, agrupamento }. */
async function linksDosTitulos(codigos, t = null) {
	const lista = [...new Set(codigos.map(n).filter((c) => c > 0))];
	const mapa = new Map();
	if (!lista.length) return mapa;
	const diretos = await b.consultar(`SELECT L.CT_RECEB_ID AS titulo, L.ID AS id, TRIM(L.SLUG) AS slug, L.STATUS AS status, L.AGRUPAMENTO AS agrupamento
		FROM ${T.link()} L WHERE L.CT_RECEB_ID IN (:lista) AND L.ORIGEM = 'RECEBER' AND L.STATUS IN ('WAITING', 'SUCCESS') ORDER BY L.ID`, { lista }, t);
	const agrupados = await b.consultar(`SELECT X.CT_RECEB_ID AS titulo, L.ID AS id, TRIM(L.SLUG) AS slug, L.STATUS AS status, 'S' AS agrupamento
		FROM ${T.titulo()} X JOIN ${T.link()} L ON L.ID = X.LINK_ID WHERE X.CT_RECEB_ID IN (:lista) AND L.AGRUPAMENTO = 'S' AND L.STATUS_AGRUPAMENTO IN (:abertos)
		AND L.STATUS <> 'CANCELED' ORDER BY L.ID`, { lista, abertos: STATUS_ABERTOS }, t);
	for (const l of [...diretos, ...agrupados]) mapa.set(n(l.titulo), { id: n(l.id), slug: texto(l.slug), status: String(l.status).toUpperCase(), agrupamento: l.agrupamento === 'S' });
	return mapa;
}

async function linkDoOrcamento(orcamento, t = null) {
	const [l] = await b.consultar(`SELECT ID AS id, TRIM(SLUG) AS slug, STATUS AS status, AGRUPAMENTO AS agrupamento FROM ${T.link()}
		WHERE ORIGEM = 'ORCAMENTO' AND ORCAMENTO_ID = :c AND (STATUS = 'WAITING' OR (STATUS = 'SUCCESS' AND CT_RECEB_ID <= 0)) ORDER BY ID DESC LIMIT 1`, { c: n(orcamento) }, t);
	return l ? { id: n(l.id), slug: texto(l.slug), status: String(l.status).toUpperCase(), agrupamento: false } : null;
}

const avisoLink = (titulo, l) => (l.status === 'SUCCESS'
	? `O link de pagamento ${l.slug} do título ${titulo} já foi pago. Confira a efetivação em Recebimentos > Links de pagamento.`
	: `O título ${titulo} já está aguardando a confirmação de outro link de pagamento (${l.slug}).`);
const avisoLinkOrcamento = (l) => (l.status === 'SUCCESS'
	? `O link de pagamento ${l.slug} deste registro já foi pago. Confira a efetivação em Recebimentos > Links de pagamento.`
	: `Este registro já possui um link de pagamento aguardando confirmação (${l.slug}).`);

// ----------------------------------------------------------------------------------------------- contexto

/**
 * alvo: { origem: 'RECEBER' | 'ORCAMENTO', codigo, empresa, cliente, documento, valor, tipo_recebimento, impedimento }
 * (montado pelo controller, que já conferiu a permissão e a visibilidade do registro).
 */
async function contexto(alvo) {
	const orcamento = alvo.origem === 'ORCAMENTO';
	const [cliente, gate, px, bb, preso] = await Promise.all([
		lerCliente(alvo.cliente), gatewayDisponivel(alvo.empresa, alvo.tipo_recebimento, { orcamento }), pixDisponivel(alvo.empresa, orcamento ? 0 : alvo.tipo_recebimento),
		orcamento ? { ativo: false, disponivel: false, motivo: '' } : bbpayDisponivel(alvo.empresa, alvo.tipo_recebimento),
		orcamento ? linkDoOrcamento(alvo.codigo) : linksDosTitulos([alvo.codigo]).then((m) => m.get(n(alvo.codigo)) || null),
	]);
	// Orçamento: o PIX Sicredi também precisa do tipo de recebimento do crédito (é ele que gera o título depois de pago)
	if (orcamento && px.disponivel) {
		const p = await gateway.parametros(alvo.empresa);
		if (!p || !(p.tipo_orcamento > 0)) Object.assign(px, { disponivel: false, motivo: 'O tipo de recebimento para crédito de orçamento não está configurado (Parâmetros e Configurações > Integrações > MaestriaTech Pagamentos).' });
	}
	let bloqueio = alvo.impedimento || '';
	if (!bloqueio && !cliente) bloqueio = 'O cliente deste registro não foi encontrado no cadastro.';
	if (!bloqueio && !(b.r2(alvo.valor) > 0)) bloqueio = 'O registro não tem valor a cobrar.';
	const tipoTela = (x) => (x ? { codigo: x.codigo, nome: x.nome } : null);
	return {
		origem: alvo.origem, codigo: n(alvo.codigo), empresa: n(alvo.empresa), documento: alvo.documento, nome: alvo.nome || '', valor: b.r2(alvo.valor), bloqueio,
		cliente: cliente ? { codigo: cliente.codigo, nome: cliente.nome, documento: cliente.documento, email: cliente.email, celular: cliente.celular, nascimento: cliente.nascimento, pessoa_fisica: cliente.pessoa_fisica } : null,
		gateway: {
			ativo: gate.ativo, disponivel: gate.disponivel, motivo: gate.motivo, tipo: tipoTela(gate.tipo),
			metodos: gate.tipo ? gate.tipo.metodos.map((m) => ({ codigo: m, nome: NOMES_METODOS[m] })) : [],
			parcelas: gate.tipo ? gate.tipo.parcelas : 0, validade: gate.tipo ? gate.tipo.validade : 0, unidade: gate.tipo ? gate.tipo.unidade : '',
		},
		pix: { ativo: px.ativo, disponivel: px.disponivel, motivo: px.motivo, tipo: tipoTela(px.tipo), expiracao: px.tipo ? px.tipo.expiracao : 0 },
		bbpay: {
			ativo: bb.ativo, disponivel: bb.disponivel, motivo: bb.motivo, tipo: tipoTela(bb.tipo), metodos: bb.tipo ? bb.tipo.metodos.map((m) => ({ codigo: m, nome: NOMES_METODOS[m] })) : [],
			validade: bb.tipo ? bb.tipo.validade : 0, unidade: bb.tipo ? bb.tipo.unidade : '', sem_endereco: !!cliente && !texto(cliente.endereco.logradouro),
		},
		link: preso,
	};
}

// -------------------------------------------------------------------------------------------- agrupamento

/** Títulos em aberto do mesmo cliente e empresa (sem o que já está preso em outro link). `visivel` filtra o que o usuário vê. */
async function titulosAbertos(alvo, { codigos = null, visivel = () => true, t = null } = {}) {
	const linhas = await b.consultar(`SELECT R.CODIGO AS codigo, TRIM(R.DOCUMENTO) AS documento, R.PARCELA AS parcela, R.VALOR AS valor, DATE_FORMAT(R.VENCIMENTO, '%Y-%m-%d') AS vencimento,
			R.VENDEDOR AS vendedor, R.CHAVE_MVTO AS chave_mvto, R.VALOR_PAGO AS valor_pago
		FROM ${b.FIN()}.ct_receb R WHERE R.CLIENTE = :cliente AND R.FILIAL = :filial AND R.VALOR > 0 AND IFNULL(R.VALOR_PAGO, 0) <= 0 AND IFNULL(R.AGRUP_DESTINO, 0) = 0
		AND (R.DATA_DESCONTO IS NULL OR R.DATA_DESCONTO <= '1900-01-01') ${codigos ? 'AND R.CODIGO IN (:codigos)' : ''}
		ORDER BY R.VENCIMENTO, R.CODIGO LIMIT 500 ${t ? 'FOR UPDATE' : ''}`, { cliente: n(alvo.cliente), filial: n(alvo.empresa), codigos: codigos || [0] }, t);
	const presos = await linksDosTitulos(linhas.map((l) => l.codigo), t);
	return linhas.filter(visivel).map((l) => {
		const preso = presos.get(n(l.codigo));
		return { codigo: n(l.codigo), documento: texto(l.documento), parcela: n(l.parcela), valor: b.r2(l.valor), vencimento: l.vencimento, bloqueio: preso ? avisoLink(n(l.codigo), preso) : '', link: preso || null };
	});
}

const codigosDe = (lista) => [...new Set((Array.isArray(lista) ? lista : []).map((x) => parseInt(x, 10)).filter((x) => x > 0))];

/** Monta o agrupamento pedido (títulos conferidos no banco + contas). pedido: { modo, titulos: [códigos], ... }. */
async function configurar(alvo, pedido, { visivel, t = null } = {}) {
	const codigos = codigosDe(pedido.titulos);
	if (!codigos.length) throw new ErroLink(422, 'Escolha os títulos do link.');
	if (codigos.length > 200) throw new ErroLink(422, 'Escolha até 200 títulos por link.');
	if (!codigos.includes(n(alvo.codigo))) throw new ErroLink(422, 'O título em que o link foi aberto precisa estar entre os escolhidos.');
	const titulos = await titulosAbertos(alvo, { codigos, visivel, t });
	const achados = new Set(titulos.map((x) => x.codigo));
	const faltam = codigos.filter((c) => !achados.has(c));
	if (faltam.length) throw new ErroLink(409, `Título(s) ${faltam.join(', ')} não podem entrar no link: já recebidos, agrupados, descontados, de outro cliente ou de outra empresa.`);
	const preso = titulos.find((x) => x.bloqueio);
	if (preso) throw new ErroLink(409, preso.bloqueio);
	let conta;
	if (pedido.modo === 'baixa_direta') {
		conta = calculo.baixaDireta({ titulos, valorCobrado: pedido.valor_cobrado, juros: pedido.juros, desconto: pedido.desconto });
	} else if (pedido.modo === 'desmembrar') {
		conta = calculo.desmembrar({
			titulos, valorLink: pedido.valor_link, parcelas: pedido.parcelas, dias: pedido.dias, intervalo: pedido.intervalo, juros: pedido.juros, desconto: pedido.desconto,
			vencimentos: Array.isArray(pedido.vencimentos) ? pedido.vencimentos : [], documento: titulos[0].documento, hoje: hoje(),
		});
	} else {
		throw new ErroLink(422, 'Escolha como cobrar os títulos: todos pelo link ou só uma parte.');
	}
	return { ...conta, titulos, documentos: titulos.map((x) => x.documento).join(', ') };
}

// ------------------------------------------------------------------------------------------------- gravar

/** Trava por cliente e empresa numa conexão própria (duas janelas abertas não geram dois links do mesmo título). */
async function comTravaDoCliente(alvo, trabalho) {
	const nome = `${bancoEmpresa.prefixo()}_link_${n(alvo.empresa)}_${n(alvo.cliente)}`.slice(0, 64);
	const trava = await db_principal.transaction();
	try {
		const [r] = await db_principal.query('SELECT GET_LOCK(:nome, 5) AS ok', { type: QueryTypes.SELECT, replacements: { nome }, transaction: trava });
		if (Number(r && r.ok) !== 1) throw new ErroLink(409, 'Outro link deste cliente está sendo gerado agora. Aguarde alguns segundos e tente de novo.');
		return await trabalho();
	} finally {
		await db_principal.query('SELECT RELEASE_LOCK(:nome)', { replacements: { nome }, transaction: trava }).catch(() => {});
		await trava.commit().catch(() => {});
	}
}

/** INSERT do link com as colunas informadas. */
function inserirEm(tabela, campos, t) {
	const nomes = Object.keys(campos);
	return b.inserir(`INSERT INTO ${tabela} (${nomes.join(', ')}) VALUES (${nomes.map((k) => `:${k}`).join(', ')})`, campos, t);
}

/** Valores, origem e agrupamento do link, iguais no gateway e no PIX Sicredi. */
function camposComuns(alvo, conta, usuario) {
	const orcamento = alvo.origem === 'ORCAMENTO';
	const base = {
		CT_RECEB_ID: orcamento ? -n(alvo.codigo) : n(alvo.codigo), STATUS: 'WAITING', ORIGEM: alvo.origem, ORCAMENTO_ID: orcamento ? n(alvo.codigo) : null,
		VALOR_LINK: conta.valor_link, VALOR_JUROS: conta.juros, VALOR_DESCONTO: conta.desconto, VALOR_COBRADO: conta.valor_cobrado, USUARIO_ID: n(usuario) || null,
	};
	if (conta.modo) Object.assign(base, { AGRUPAMENTO: 'S', STATUS_AGRUPAMENTO: 'PENDENTE', DIAS_PRIMEIRO_VENCIMENTO: conta.dias, INTERVALO_DIAS: conta.intervalo });
	return base;
}

async function gravarAgrupamento(linkId, conta, t) {
	for (const x of conta.titulos) await inserirEm(T.titulo(), { LINK_ID: linkId, CT_RECEB_ID: x.codigo, VALOR_ORIGINAL: x.valor }, t);
	for (const p of conta.parcelas) {
		await inserirEm(T.parcela(), {
			LINK_ID: linkId, TIPO: p.tipo, PARCELA: p.parcela, DOCUMENTO: p.documento, VALOR_NOMINAL: p.nominal, VALOR_JUROS: p.juros, VALOR_DESCONTO: p.desconto,
			VALOR: p.valor, VENCIMENTO: p.vencimento, COMPETENCIA: p.competencia,
		}, t);
	}
}

/** Confere de novo, com os títulos travados, que nada mudou enquanto o serviço respondia. */
async function conferirNaGravacao(alvo, conta, t) {
	if (alvo.origem === 'ORCAMENTO') {
		const preso = await linkDoOrcamento(alvo.codigo, t);
		if (preso) throw new ErroLink(409, avisoLinkOrcamento(preso));
		return;
	}
	const codigos = conta.titulos ? conta.titulos.map((x) => x.codigo) : [n(alvo.codigo)];
	const linhas = await b.consultar(`SELECT CODIGO AS codigo, VALOR AS valor FROM ${b.FIN()}.ct_receb WHERE CODIGO IN (:codigos) AND IFNULL(VALOR_PAGO, 0) <= 0
		AND IFNULL(AGRUP_DESTINO, 0) = 0 FOR UPDATE`, { codigos }, t);
	if (linhas.length !== codigos.length) throw new ErroLink(409, 'Um dos títulos foi recebido ou agrupado enquanto o link era gerado.');
	const presos = await linksDosTitulos(codigos, t);
	for (const [codigo, l] of presos) throw new ErroLink(409, avisoLink(codigo, l));
}

function gravarLink(alvo, conta, campos, usuario, antes = async () => ({})) {
	return b.emTransacao(null, async (t) => {
		await conferirNaGravacao(alvo, conta, t);
		const extras = await antes(t);
		const id = await inserirEm(T.link(), { ...camposComuns(alvo, conta, usuario), ...campos, ...(extras.campos || {}) }, t);
		if (extras.depois) await extras.depois(id);
		if (conta.modo) await gravarAgrupamento(id, conta, t);
		return id;
	});
}

// ------------------------------------------------------------------------------------------------- validar

const EMAIL = /^[^\s@;,]+@[^\s@;,]+\.[^\s@;,]+$/;

/** Dados do cliente digitados na janela por cima dos do cadastro. */
function clienteDaJanela(cliente, d = {}) {
	const pegar = (campo) => (d[campo] === undefined || d[campo] === null ? cliente[campo] : texto(d[campo]));
	const documento = pegar('documento');
	return { ...cliente, nome: pegar('nome'), documento, email: pegar('email'), celular: pegar('celular'), nascimento: pegar('nascimento'), pessoa_fisica: soDigitos(documento).length !== 14 };
}

function validarCliente(c, { forma }) {
	const erros = [];
	const doc = soDigitos(c.documento);
	if (!c.nome) erros.push({ campo: 'nome', mensagem: 'Informe o nome do cliente.' });
	if (![11, 14].includes(doc.length) || /^(\d)\1+$/.test(doc)) erros.push({ campo: 'documento', mensagem: 'Informe o CPF ou CNPJ completo do cliente.' });
	if (forma === 'bbpay') {
		if (c.email && !EMAIL.test(c.email)) erros.push({ campo: 'email', mensagem: 'Corrija o e-mail do cliente ou deixe em branco.' });
		if (soDigitos(c.celular) && !bbpay.telefone(c.celular)) erros.push({ campo: 'celular', mensagem: 'Informe o celular com DDD ou deixe em branco.' });
	}
	if (forma === 'gateway') {
		if (!EMAIL.test(c.email)) erros.push({ campo: 'email', mensagem: 'Informe um e-mail válido do cliente.' });
		if (soDigitos(c.celular).length < 10) erros.push({ campo: 'celular', mensagem: 'Informe o celular do cliente com DDD.' });
		const nasc = calculo.dataValida(c.nascimento);
		if (!nasc || nasc <= '1900-01-01' || nasc > hoje()) {
			erros.push({ campo: 'nascimento', mensagem: c.pessoa_fisica ? 'Informe a data de nascimento do cliente.' : 'Informe a data de nascimento do responsável (ou a de abertura da empresa).' });
		}
	}
	return erros;
}

const erroDeCampos = (erros) => new ErroLink(422, erros.map((e) => e.mensagem).join(' '), { campos: erros.map((e) => e.campo), erros: erros.map((e) => e.mensagem) });

/** Link anterior ainda aguardando: confere no serviço (pode ter vencido). Cancelado libera; pago ou aguardando impede. */
async function liberarLinkAnterior(alvo, codigos) {
	const orcamento = alvo.origem === 'ORCAMENTO';
	const ler = async () => (orcamento ? [[n(alvo.codigo), await linkDoOrcamento(alvo.codigo)]].filter((x) => x[1]) : [...(await linksDosTitulos(codigos))]);
	const presos = await ler();
	if (!presos.length) return;
	const conferidos = new Set();
	for (const [, l] of presos) {
		if (l.status !== 'WAITING' || conferidos.has(l.id)) continue;
		conferidos.add(l.id);
		await efetivacao.atualizar(l.id).catch(() => null);
	}
	const [resta] = await ler();
	if (!resta) return;
	throw new ErroLink(409, orcamento ? avisoLinkOrcamento(resta[1]) : avisoLink(resta[0], resta[1]), { link: resta[1] });
}

// ----------------------------------------------------------------------------------------------- PIX Sicredi

/** Cobranças Pix que impedem outra: ativa dentro da validade, ou paga e ainda não baixada (mesmo com o link excluído). */
async function conferirCobrancasPix(alvo, codigos) {
	const orcamento = alvo.origem === 'ORCAMENTO';
	const [c] = await b.consultar(`SELECT ID AS id, PIX_STATUS AS status, IFNULL(CONTA_RECEBER_ID, 0) AS titulo FROM ${T.pix()} WHERE PIX_TIPO = 'COBRANCA'
		AND ${orcamento ? "PIX_ORIGEM = 'ORCAMENTO' AND PIX_ORCAMENTO_ID IN (:codigos)" : "PIX_ORIGEM = 'RECEBER' AND CONTA_RECEBER_ID IN (:codigos)"}
		AND ((PIX_STATUS = 'ATIVA' AND PIX_DATA_EXPIRACAO > :agora) OR (PIX_STATUS = 'CONCLUIDA' AND IFNULL(PIX_BAIXADO, 'N') <> 'S')) ORDER BY ID DESC LIMIT 1`,
	{ codigos, agora: `${b.agora().data} ${b.agora().hora}` });
	if (!c) return;
	const nome = orcamento ? `O registro ${n(alvo.codigo)}` : `O título ${n(c.titulo)}`;
	throw new ErroLink(409, c.status === 'ATIVA' ? `${nome} já possui um PIX ativo aguardando pagamento.` : `${nome} já teve um PIX pago (cobrança ${n(c.id)}) que ainda não foi baixado. Confira em Recebimentos > Links de pagamento antes de cobrar de novo.`);
}

const somarSegundos = (s) => new Date(Date.now() + s * 1000);
const dataHoraSql = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;

async function gerarPix(alvo, conta, cliente, px, usuario) {
	const bancos = require('../../vendas/pdv/pix/bancos');
	const brcode = require('../../vendas/pdv/pix/brcode');
	const { tipo, conf } = px;
	const orcamento = alvo.origem === 'ORCAMENTO';
	let cob;
	const txid = brcode.novoTxid(32, 'SAX');
	try {
		cob = await bancos.criarCliente({
			provedor: 'SICREDI', ambiente: conf.homologacao ? 'T' : 'P', clientId: conf.clientId, clientSecret: conf.clientSecret, certPem: conf.cert, chavePem: conf.key,
			ca: conf.ca, senha: conf.senha, chaveCache: `${bancoEmpresa.prefixo()}:tipo${tipo.codigo}`,
		}).criar(txid, {
			valor: conta.valor_cobrado, expiracao: tipo.expiracao, chave: tipo.chave, solicitacao: `${orcamento ? 'Orcamento' : 'Titulo'} ${n(alvo.codigo)}`,
			devedor: { documento: cliente.documento, nome: cliente.nome },
		});
	} catch (erro) {
		if (erro instanceof ErroLink) throw erro;
		throw new ErroLink(erro.status && erro.status < 500 ? 422 : 502, `Não foi possível gerar o PIX no Sicredi: ${erro.message}`);
	}
	const copiaCola = cob.copiaCola || (cob.location ? brcode.dinamico({ location: cob.location, nome: tipo.recebedor, cidade: tipo.cidade }) : '');
	if (!copiaCola) throw new ErroLink(502, 'O Sicredi criou a cobrança sem o código do QR Code.');
	const agora = new Date();
	const documento = conta.modo ? `AGRUPAMENTO: ${conta.documentos}` : alvo.documento;
	try {
		return await gravarLink(alvo, conta, {
			NOME_LINK: `MaestriaTech - ${documento}`.slice(0, 200), APP: 'SICREDI', TIPO: 'SICREDI', INSTALLMENTS: 1, METODO: 'PIX', METODO_TP_RECE: 'PIX', PARCELAS: 1,
			URL: cob.location.slice(0, 200), TEXTO_QRCODE: copiaCola, TEXTO_ID: cob.txid || txid, CREATED_AT: dataHoraSql(agora),
		}, usuario, async (t) => {
			const id = await inserirEm(T.pix(), {
				CONTA_RECEBER_ID: orcamento ? null : n(alvo.codigo), PIX_TIPO: 'COBRANCA', PIX_PROVEDOR: 'SICREDI', PIX_ORIGEM: alvo.origem, PIX_ORCAMENTO_ID: orcamento ? n(alvo.codigo) : null,
				PIX_TIPO_RECEBIMENTO_ID: tipo.codigo, TRANSACTION_ID: cob.txid || txid, PIX_VALOR: conta.valor_cobrado, PIX_STATUS: 'ATIVA', PIX_EXPIRACAO_SEGUNDOS: tipo.expiracao,
				PIX_DATA_CRIACAO: dataHoraSql(agora), PIX_DATA_EXPIRACAO: dataHoraSql(somarSegundos(tipo.expiracao)), URL: cob.location, EMV: copiaCola, BASE64: '',
				PIX_DEVEDOR_DOCUMENTO: soDigitos(cliente.documento).slice(0, 18), PIX_DEVEDOR_NOME: cliente.nome.slice(0, 100), PIX_BAIXADO: 'N', PIX_USUARIO_ID: n(usuario) || null,
			}, t);
			return { campos: { PIX_ID: id, SOLICITACAO_ID: id, SLUG: `PIX${String(id).padStart(10, '0')}` } };
		});
	} catch (erro) {
		console.error('Link de pagamento: PIX criado no Sicredi e não gravado:', erro);
		throw new ErroLink(erro.status || 500, `O PIX foi criado no Sicredi (txid ${cob.txid || txid}), mas não foi gravado no MaestriaTech: ${erro instanceof ErroLink ? erro.message : 'erro no banco de dados'}. Não envie este PIX ao cliente e gere outro.`);
	}
}

// ------------------------------------------------------------------------------------------------- gateway

function escolherMetodos(tipo, pedidos) {
	if (pedidos === undefined || pedidos === null) return tipo.metodos;
	const lista = METODOS.filter((m) => (Array.isArray(pedidos) ? pedidos : []).map((x) => String(x).toUpperCase()).includes(m));
	if (!lista.length) throw new ErroLink(422, 'Escolha ao menos uma forma de pagamento.', { campos: ['metodos'] });
	const fora = lista.filter((m) => !tipo.metodos.includes(m));
	if (fora.length) throw new ErroLink(422, `${fora.map((m) => NOMES_METODOS[m]).join(', ')}: forma não liberada no tipo de recebimento ${tipo.codigo} - ${tipo.nome}.`, { campos: ['metodos'] });
	return lista;
}

async function gerarGateway(alvo, conta, cliente, gate, pedido, usuario) {
	const { tipo, parametros } = gate;
	const metodos = escolherMetodos(tipo, pedido.metodos);
	const parcelas = pedido.parcelas_cartao === undefined || pedido.parcelas_cartao === '' ? 1 : Number(pedido.parcelas_cartao);
	if (!Number.isInteger(parcelas) || parcelas < 1 || parcelas > tipo.parcelas) throw new ErroLink(422, `As parcelas do cartão devem ser de 1 a ${tipo.parcelas}.`, { campos: ['parcelas_cartao'] });
	const documento = conta.modo ? `AGRUPAMENTO: ${conta.documentos}`.slice(0, 100) : alvo.documento;
	let criado;
	try {
		criado = await gateway.criar(parametros, {
			documento, valor: conta.valor_cobrado, cliente, endereco: cliente.endereco, metodos, parcelas, validade: tipo.validade, unidade: tipo.unidade,
		});
	} catch (erro) {
		if (erro.demorou) erro.message += '. O link pode ter sido criado no MaestriaTech Pagamentos: confira no painel antes de tentar de novo.';
		throw erro;
	}
	try {
		if (criado.url.length > 200 || criado.slug.length > 20) throw new Error('endereço ou identificador maior que o campo do banco');
		return await gravarLink(alvo, conta, {
			SLUG: criado.slug, NOME_LINK: criado.nome.slice(0, 200), SOLICITACAO_ID: criado.solicitacao, CART_ID: criado.carrinho, APP: criado.app.slice(0, 50), URL: criado.url,
			CREATED_AT: criado.criado_em || `${b.agora().data} ${b.agora().hora}`, INSTALLMENTS: parcelas, METODO_TP_RECE: tipo.metodos.join(','), PARCELAS: tipo.parcelas,
		}, usuario);
	} catch (erro) {
		console.error('Link de pagamento: criado no gateway e não gravado:', erro);
		throw new ErroLink(erro.status || 500, `O link ${criado.slug} foi criado no MaestriaTech Pagamentos, mas não foi gravado no MaestriaTech: ${erro instanceof ErroLink ? erro.message : 'erro no banco de dados'}. Um pagamento por ele não seria reconhecido: cancele-o no painel do MaestriaTech Pagamentos (${criado.url}).`, { slug: criado.slug, url: criado.url });
	}
}

// -------------------------------------------------------------------------------------------------- BB Pay

async function gerarBbpay(alvo, conta, cliente, bb, pedido, usuario) {
	const { tipo, parametros } = bb;
	const metodos = escolherMetodos(tipo, pedido.metodos);
	const descricao = `MaestriaTech - ${alvo.documento}`.slice(0, 200);
	let criado;
	try {
		criado = await bbpay.criar(parametros, {
			convenio: tipo.convenio, valor: conta.valor_cobrado, descricao, cliente, endereco: cliente.endereco, formas: metodos, validade: tipo.validade, unidade: tipo.unidade,
		});
	} catch (erro) {
		if (erro.demorou) erro.message += ' A solicitação pode ter sido criada: confira no portal do BB Pay antes de tentar de novo.';
		throw erro;
	}
	try {
		const slug = `BB${criado.numero}`;
		if (criado.url.length > 200 || slug.length > 20) throw new Error('endereço ou número maior que o campo do banco');
		return await gravarLink(alvo, conta, {
			SLUG: slug, NOME_LINK: descricao, SOLICITACAO_ID: Number(criado.numero), APP: 'BBPAY', TIPO: 'BBPAY', URL: criado.url, CREATED_AT: `${b.agora().data} ${b.agora().hora}`,
			INSTALLMENTS: 1, PARCELAS: 1, METODO: metodos.length === 1 ? metodos[0] : 'NENHUM', METODO_TP_RECE: metodos.join(','), TEXTO_QRCODE: criado.copia_cola || null, TEXTO_ID: criado.txid || null,
			LINHA_DIGITAVEL: criado.linha_digitavel || null, CODIGO_BARRAS: criado.codigo_barras || null, NUMERO_CONVENIO: tipo.convenio, TIPO_RECEBIMENTO_ID: tipo.codigo,
		}, usuario);
	} catch (erro) {
		console.error('Link de pagamento: criado no BB Pay e não gravado:', erro);
		throw new ErroLink(erro.status || 500, `A solicitação ${criado.numero} foi criada no BB Pay, mas não foi gravada no MaestriaTech: ${erro instanceof ErroLink ? erro.message : 'erro no banco de dados'}. Um pagamento por ela não seria reconhecido: cancele-a no portal do BB Pay (${criado.url}).`, { url: criado.url });
	}
}

// --------------------------------------------------------------------------------------------------- gerar

/**
 * Gera o link. pedido: { forma: 'gateway' | 'pix' | 'bbpay', cliente: { nome, documento, email, celular, nascimento }, metodos, parcelas_cartao,
 *   valor (total cobrado), juros, desconto, agrupamento: { modo, titulos, ... }, confirmar_diferenca }.
 * Devolve { id, conta, logs } — o controller lê o detalhe do link e faz a auditoria.
 */
async function gerar(alvo, pedido = {}, { usuario = null, visivel } = {}) {
	if (alvo.impedimento) throw new ErroLink(409, alvo.impedimento);
	const forma = ['pix', 'bbpay'].includes(pedido.forma) ? pedido.forma : 'gateway';
	const orcamento = alvo.origem === 'ORCAMENTO';
	if (forma === 'bbpay' && (orcamento || (pedido.agrupamento && pedido.agrupamento.modo))) throw new ErroLink(422, 'O BB Pay cobra um título por link: use o MaestriaTech Pagamentos ou o PIX Sicredi para vários títulos, orçamentos e pedidos.');
	const cadastro = await lerCliente(alvo.cliente);
	if (!cadastro) throw new ErroLink(409, 'O cliente deste registro não foi encontrado no cadastro.');
	if (!(b.r2(alvo.valor) > 0)) throw new ErroLink(409, 'O registro não tem valor a cobrar.');
	let ctx;
	if (forma === 'pix') ctx = await pixDisponivel(alvo.empresa, orcamento ? 0 : alvo.tipo_recebimento);
	else if (forma === 'bbpay') ctx = await bbpayDisponivel(alvo.empresa, alvo.tipo_recebimento);
	else ctx = await gatewayDisponivel(alvo.empresa, alvo.tipo_recebimento, { orcamento });
	if (!ctx.disponivel) throw new ErroLink(409, ctx.motivo || 'O PIX Sicredi não está ativo para esta empresa.');
	if (orcamento && forma === 'pix') {
		const p = await gateway.parametros(alvo.empresa);
		if (!p || !(p.tipo_orcamento > 0)) throw new ErroLink(409, 'O tipo de recebimento para crédito de orçamento não está configurado (Parâmetros e Configurações > Integrações > MaestriaTech Pagamentos).');
	}
	const cliente = clienteDaJanela(cadastro, pedido.cliente);
	const erros = validarCliente(cliente, { forma });
	if (erros.length) throw erroDeCampos(erros);
	const agrupar = !orcamento && pedido.agrupamento && pedido.agrupamento.modo;
	const codigos = agrupar ? codigosDe(pedido.agrupamento.titulos) : [n(alvo.codigo)];

	return comTravaDoCliente(alvo, async () => {
		await liberarLinkAnterior(alvo, codigos);
		let conta;
		if (agrupar) {
			conta = await configurar(alvo, pedido.agrupamento, { visivel });
			if (conta.confere === false && !pedido.confirmar_diferenca) {
				throw new ErroLink(409, `O valor a cobrar (R$ ${b.moeda(conta.valor_cobrado)}) é diferente do total dos títulos com juros e desconto (R$ ${b.moeda(conta.valor_esperado)}). Confirme para gerar assim mesmo.`, { confirmar: 'diferenca' });
			}
		} else if (orcamento) {
			const total = calculo.reais(calculo.cent(pedido.valor === undefined || pedido.valor === '' ? alvo.valor : pedido.valor));
			if (!(total > 0)) throw new ErroLink(422, 'Informe um valor maior que zero.', { campos: ['valor'] });
			conta = { valor_link: total, valor_cobrado: total, juros: 0, desconto: 0 };
		} else {
			conta = calculo.valores({ titulo: alvo.valor, juros: pedido.juros, desconto: pedido.desconto, total: pedido.valor });
		}
		if (await temColuna('conta_receber_pix', 'PIX_TIPO')) await conferirCobrancasPix(alvo, codigos);
		let id;
		if (forma === 'pix') id = await gerarPix(alvo, conta, cliente, ctx, usuario);
		else if (forma === 'bbpay') id = await gerarBbpay(alvo, conta, cliente, ctx, pedido, usuario);
		else id = await gerarGateway(alvo, conta, cliente, ctx, pedido, usuario);
		const link = await lerLink(null, id);
		return { id, link, conta, cliente, logs: textosDoLog(alvo, conta, cliente, link, forma) };
	});
}

/** Linhas da tabela `log`, com o texto do desktop (ação 1). */
function textosDoLog(alvo, conta, cliente, link, forma) {
	const valor = b.moeda(conta.valor_cobrado);
	const orcamento = alvo.origem === 'ORCAMENTO';
	const saida = [];
	if (forma === 'pix') {
		saida.push(`LINK DE PAGAMENTO PIX SICREDI GERADO (${orcamento ? 'PEDIDO' : 'CONTAS A RECEBER'}) - ${orcamento ? 'Orcamento' : 'Titulo'}: ${n(alvo.codigo)}; Valor: ${valor}; Slug: ${link.slug}`);
	} else if (forma === 'bbpay') {
		saida.push(`LINK DE PAGAMENTO BB PAY GERADO (CONTAS A RECEBER) - Documento: ${alvo.documento}; Cliente: ${cliente.nome}; Valor: ${valor}; Solicitacao: ${link.solicitacao_id}`);
	} else {
		const documento = conta.modo ? `AGRUPAMENTO: ${conta.documentos}`.slice(0, 100) : alvo.documento;
		saida.push(`LINK DE PAGAMENTO GERADO (${orcamento ? 'PEDIDO' : 'CONTAS A RECEBER'}) - Documento: ${documento}; Cliente: ${cliente.nome}; Valor: ${valor}; Slug: ${link.slug}`);
	}
	if (orcamento) saida.push(`LINK DE PAGAMENTO GERADO PARA O ORCAMENTO NUM. ${n(alvo.codigo)}; VALOR: ${valor}; SLUG: ${link.slug}`);
	if (conta.modo) saida.push(`LINK DE PAGAMENTO COM AGRUPAMENTO GERADO. LINK: ${link.id}; TITULOS: ${conta.documentos}; VALOR DO LINK: ${b.moeda(conta.valor_link)}; JUROS: ${b.moeda(conta.juros)}; DESCONTO: ${b.moeda(conta.desconto)}`);
	return saida;
}

/** Imagem do QR Code (PNG em data URL) do endereço do link ou do Pix Copia e Cola. */
async function qrCode(conteudo) {
	if (!conteudo) return '';
	try {
		const png = await require('bwip-js').toBuffer({ bcid: 'qrcode', text: conteudo, scale: 5, eclevel: 'M', paddingwidth: 4, paddingheight: 4, backgroundcolor: 'FFFFFF' });
		return `data:image/png;base64,${png.toString('base64')}`;
	} catch (erro) {
		console.error('Link de pagamento: QR Code não gerado:', erro.message);
		return '';
	}
}

module.exports = {
	contexto, titulosAbertos, configurar, gerar, qrCode, empresasAtivas, tipoDoLink, tipoDoBbpay, bbpayDisponivel, linksDosTitulos, linkDoOrcamento, validarCliente, clienteDaJanela, escolherMetodos, textosDoLog,
	METODOS, NOMES_METODOS,
};
