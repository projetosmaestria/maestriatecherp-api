const b = require('../../financeiro/baixa/banco');
const caixaBalcao = require('../../financeiro/caixa_balcao');
const c = require('../conferencia/comum');
const regras = require('./regras');

/*
 * Nextop (Cash: monitoramento do caixa junto com as câmeras) no SAX PDV, como no desktop
 * (Forms And Units/_Shared/integracoes/nextop/uIntegracaoNextop.pas e VENDAS/PDV/uVendaRapidaNextop.pas).
 *
 * Os eventos (item, cupom, pagamento, caixa) saem da estação na hora, pela ponte de 32 bits sax_nextop.exe que carrega a
 * libCash32.dll da Nextop; a API guarda só o que o desktop também guarda, nas mesmas tabelas (decisões de 20/12/2026):
 *   - principal.integracao_nextop: ativa, servidor e porta por empresa (cadastro em Integrações > Nextop);
 *   - principal.cupom_nextop: número do cupom por série, o mesmo sequencial do desktop (MAX(CUPOM) + 1), ligado à nota;
 *   - principal.cupom_aberto_nextop: o cupom aberto de cada usuário (o desktop não deixa fechar o caixa com cupom aberto);
 *   - financeiro.mov_caixa.NEXTOP_ID: o "Caixa Nextop" da sessão de caixa (obrigatório com a integração ativa);
 *   - financeiro.tip_rece.ESPECIE_PAGAMENTO_NEXTOP: a espécie do pagamento (1 dinheiro … 99 personalizado).
 * A pdv_estacao.NEXTOP_CAIXA guarda o caixa Nextop da estação, sugerido na abertura do caixa.
 *
 * Bases sem as tabelas da Nextop (o desktop as cria) ficam com a integração desligada.
 */

const ESPECIES = {
	1: 'Dinheiro', 2: 'Cartão próprio', 3: 'Cartão de terceiros', 4: 'Cheque à vista', 5: 'Cheque pré',
	6: 'Ticket/Vale', 7: 'Contra vale', 99: 'Personalizado',
};
const MAX_RESERVA = 20;

const semEstrutura = (e) => c.tabelaNaoExiste(e) || c.colunaNaoExiste(e);

/** Número do caixa da Nextop digitado (não é código de registro: sem decodificar). NaN vira 0. */
const numeroCaixa = (v) => {
	const n = Math.trunc(Number(String(v ?? '').trim() || 0));
	return Number.isFinite(n) ? n : 0;
};

/** Parâmetro da empresa (integracao_nextop) ou null quando a base não tem a tabela ou a empresa não tem a linha. */
async function parametro(filial, t = null) {
	try {
		const l = await c.primeira(`SELECT ID, ATIVO, TRIM(SERVIDOR) SERVIDOR, PORTA, INTEGRAR_PEDIDO, CAIXA_PEDIDO_ID
			FROM ${c.PRI()}.integracao_nextop WHERE EMPRESA_ID = :f ORDER BY ID LIMIT 1`, { f: filial }, t);
		if (!l) return null;
		return {
			id: Number(l.ID), ativo: c.sim(l.ATIVO), servidor: c.texto(l.SERVIDOR) || '127.0.0.1', porta: Number(l.PORTA) || 8090,
			integrar_pedido: c.sim(l.INTEGRAR_PEDIDO), caixa_pedido: Number(l.CAIXA_PEDIDO_ID) || 0,
		};
	} catch (e) {
		if (semEstrutura(e)) return null;
		throw e;
	}
}

/** Integração ligada na empresa. */
async function ativa(filial, t = null) {
	const p = await parametro(filial, t);
	return !!(p && p.ativo);
}

/**
 * Espécie Nextop de cada forma do PDV, pelo tipo de recebimento que a venda usa (tip_rece.ESPECIE_PAGAMENTO_NEXTOP,
 * como o TVendaRapidaNextop.FecharVenda): 99 (personalizado) leva a descrição "PERSONALIZADO"; as outras, a do tipo.
 * tipos: { dinheiro, credito, debito, pix } → tip_rece.CODIGO (contexto.tiposRecebimento).
 */
async function especies(tipos, t = null) {
	const codigos = Object.values(tipos || {}).map(Number).filter((x) => x > 0);
	let linhas = [];
	if (codigos.length) {
		try {
			linhas = await c.consultar(`SELECT CODIGO, TRIM(DESCRICAO) DESCRICAO, ESPECIE_PAGAMENTO_NEXTOP ESPECIE
				FROM ${c.P()}_financeiro.tip_rece WHERE CODIGO IN (:codigos)`, { codigos }, t);
		} catch (e) {
			if (!semEstrutura(e)) throw e;
		}
	}
	const r = {};
	for (const forma of ['dinheiro', 'credito', 'debito', 'pix', 'prazo']) {
		const l = linhas.find((x) => Number(x.CODIGO) === Number(tipos && tipos[forma]));
		const codigo = Number(l && l.ESPECIE) || 99;
		r[forma] = { codigo, descricao: codigo === 99 ? 'PERSONALIZADO' : c.cortar(c.texto(l && l.DESCRICAO) || ESPECIES[codigo], 25) };
	}
	// Sem o tipo de recebimento do dinheiro, o dinheiro continua sendo a espécie 1 (o troco também vai como 1, DINHEIRO)
	if (!(tipos && tipos.dinheiro)) r.dinheiro = { codigo: 1, descricao: 'DINHEIRO' };
	return r;
}

/**
 * Configuração da Nextop para a estação (contexto do PDV): null com a integração desligada. A ponte da estação usa o
 * servidor, a porta e o caixa Nextop da sessão aberta (ou o da estação, antes de abrir o caixa).
 */
async function configuracao(filial, est, sessao, tipos, t = null) {
	const p = await parametro(filial, t);
	if (!p || !p.ativo) return null;
	let caixaSessao = 0;
	if (sessao) caixaSessao = await caixaDaSessao(sessao.id || sessao, t);
	return {
		ativo: true, servidor: p.servidor, porta: p.porta,
		caixa: caixaSessao || (est && est.nextop_caixa) || 0, caixa_estacao: (est && est.nextop_caixa) || 0, caixa_sessao: caixaSessao,
		especies: await especies(tipos, t),
	};
}

/** mov_caixa.NEXTOP_ID da sessão (0 = sem). */
async function caixaDaSessao(sessao, t = null) {
	try {
		const l = await c.primeira(`SELECT NEXTOP_ID FROM ${c.P()}_financeiro.mov_caixa WHERE CODIGO = :s`, { s: Number(sessao) || 0 }, t);
		return Number(l && l.NEXTOP_ID) || 0;
	} catch (e) {
		if (semEstrutura(e)) return 0;
		throw e;
	}
}

/** Grava o caixa Nextop na sessão aberta (abertura do caixa). */
async function gravarCaixaDaSessao(t, sessao, caixaNextop) {
	await c.executar(`UPDATE ${c.P()}_financeiro.mov_caixa SET NEXTOP_ID = :n WHERE CODIGO = :s`, { n: caixaNextop || null, s: Number(sessao) }, t);
}

/**
 * Caixa Nextop da abertura: o informado ou o da estação. Com a integração ativa é obrigatório (1 a 999, como o
 * "Caixa Nextop" do Movimento de caixa do desktop); sem ela, é ignorado.
 */
async function caixaDaAbertura(filial, est, informado) {
	if (!(await ativa(filial))) return 0;
	const n = numeroCaixa(informado) || (est && est.nextop_caixa) || 0;
	if (!(n >= 1 && n <= 999)) {
		throw new regras.ErroPdv(422, 'nextop_caixa', 'Informe o caixa da Nextop desta estação (de 1 a 999): é o número do caixa no monitoramento da Nextop.');
	}
	return n;
}

/** Cupons abertos (cupom_aberto_nextop) de uma sessão de caixa: o fechamento fica bloqueado com algum. */
async function abertosNaSessao(sessao, t = null) {
	try {
		const linhas = await c.consultar(`SELECT A.ID, TRIM(A.CUPOM_ID) CUPOM, A.USUARIO_ID, A.DATA, TRIM(V.APELIDO) APELIDO
			FROM ${c.PRI()}.cupom_aberto_nextop A LEFT JOIN ${c.PUB()}.cad_vend V ON V.CODIGO = A.USUARIO_ID
			WHERE A.CAIXA_ABERTO_ID = :s ORDER BY A.ID`, { s: Number(sessao) || 0 }, t);
		return linhas.map((l) => ({ cupom: Number(l.CUPOM) || 0, usuario: Number(l.USUARIO_ID) || 0, apelido: c.texto(l.APELIDO), aberto_em: c.dataSql(l.DATA) }));
	} catch (e) {
		if (semEstrutura(e)) return [];
		throw e;
	}
}

/** Erro do fechamento com cupom aberto (como o desktop: "Não é possível fechar o caixa! O cupom N do usuário X está aberto!"). */
function erroCupomAberto(abertos, usuario) {
	const outros = abertos.filter((a) => a.usuario !== Number(usuario));
	const lista = abertos.map((a) => `${a.cupom}${a.apelido ? ` (${a.apelido})` : ''}`).join(', ');
	return new regras.ErroPdv(409, 'nextop_cupom_aberto',
		`Não é possível fechar o caixa: ${abertos.length === 1 ? 'o cupom' : 'os cupons'} ${lista} da Nextop ${abertos.length === 1 ? 'está aberto' : 'estão abertos'}.`
		+ (outros.length ? ' Peça ao operador que abriu para concluir ou cancelar a venda.' : ' Cancele a venda em andamento e feche de novo.'),
	{ cupons: abertos });
}

/** Próximo número do cupom da série (o mesmo sequencial do desktop, TCupomNextop.CreateNovoCupom). */
async function proximoNumero(t, serie) {
	const l = await c.primeira(`SELECT IFNULL(MAX(CUPOM), 0) ULTIMO FROM ${c.PRI()}.cupom_nextop WHERE SERIE_ID = :serie FOR UPDATE`, { serie }, t);
	return (Number(l && l.ULTIMO) || 0) + 1;
}

/**
 * POST /pdv/nextop/cupom — { empresa, quantidade }: reserva o número do cupom para a venda que começa.
 * quantidade 1 (padrão): o cupom fica aberto (cupom_aberto_nextop, com a sessão de caixa) e os cupons que o operador
 * deixou abertos sem venda gravada voltam em `cancelar` (a estação manda o cancelamento da venda à Nextop, como o
 * AberturaCupom do desktop) e ficam cancelados. quantidade > 1 (até 20): reserva números para a venda sem conexão, sem
 * abrir; ligados à venda quando ela chegar.
 */
async function reservar(req, corpo = {}) {
	const ctx = require('./contexto');
	const estacao = require('./estacao');
	const filial = c.inteiro(corpo.empresa);
	await ctx.exigirAcesso(req, filial);
	if (!(await ativa(filial))) throw new regras.ErroPdv(422, 'nextop_desligada', 'A integração com a Nextop não está ativa nesta empresa (Integrações > Nextop).');
	const est = await estacao.daMaquina(req, filial);
	const serie = ctx.serieDaEstacao(est);
	if (!est || !serie) throw new regras.ErroPdv(422, 'estacao_nao_configurada', 'Esta estação ainda não foi configurada (F12 > Configurar estação).');
	const quantidade = Math.min(MAX_RESERVA, Math.max(1, c.inteiro(corpo.quantidade) || 1));
	const usuario = Number(req.userId) || 0;
	const abrir = quantidade === 1;
	const sessao = abrir ? await caixaBalcao.abertaDoUsuario(null, usuario) : null;
	if (abrir && !sessao) throw new regras.ErroPdv(422, 'caixa_fechado', 'Abra o caixa para vender (F12 > Abrir caixa).');
	return b.emTransacao(null, async (t) => {
		const cancelar = [];
		if (abrir) {
			// Cupom que o operador deixou aberto: sem nota, é cancelado (na Nextop, pela estação); com nota, só sai da lista
			const abertos = await c.consultar(`SELECT ID, TRIM(CUPOM_ID) CUPOM FROM ${c.PRI()}.cupom_aberto_nextop WHERE USUARIO_ID = :u FOR UPDATE`, { u: usuario }, t);
			for (const a of abertos) {
				const cp = await c.primeira(`SELECT ID, NOTA_FISCAL_ID, SERIE_ID FROM ${c.PRI()}.cupom_nextop WHERE CUPOM = :cupom AND USUARIO_ID = :u ORDER BY ID DESC LIMIT 1`,
					{ cupom: Number(a.CUPOM) || 0, u: usuario }, t);
				if (cp && !Number(cp.NOTA_FISCAL_ID)) {
					await c.executar(`UPDATE ${c.PRI()}.cupom_nextop SET CANCELADO = 'S' WHERE ID = :id`, { id: cp.ID }, t);
					cancelar.push(Number(a.CUPOM));
				}
			}
			if (abertos.length) await c.executar(`DELETE FROM ${c.PRI()}.cupom_aberto_nextop WHERE USUARIO_ID = :u`, { u: usuario }, t);
		}
		const cupons = [];
		let numero = await proximoNumero(t, serie.codigo);
		for (let i = 0; i < quantidade; i += 1, numero += 1) {
			await c.executar(`INSERT INTO ${c.PRI()}.cupom_nextop (SERIE_ID, NOTA_FISCAL_ID, CUPOM, USUARIO_ID, CANCELADO) VALUES (:serie, NULL, :cupom, :u, 'N')`,
				{ serie: serie.codigo, cupom: numero, u: usuario }, t);
			cupons.push(numero);
		}
		if (abrir) {
			await c.executar(`INSERT INTO ${c.PRI()}.cupom_aberto_nextop (USUARIO_ID, DATA, PROCESS_ID, CUPOM_ID, CAIXA_ABERTO_ID) VALUES (:u, NOW(), 0, :cupom, :sessao)`,
				{ u: usuario, cupom: String(cupons[0]), sessao: Number(sessao.id) }, t);
		}
		if (cancelar.length) {
			const apelido = await c.apelidoDe(usuario, t);
			await c.logDesktop(t, req, apelido, '5', `SAX PDV: INTEGRAR O CANCELAMENTO DA VENDA NEXTOP: ${cancelar.join(', ')} AO ABRIR NOVO CUPOM ${cupons[0]}`);
		}
		return { serie: serie.codigo, cupom: abrir ? cupons[0] : null, cupons, cancelar };
	});
}

/** POST /pdv/nextop/cupom/:cupom/cancelar — { empresa }: a venda do cupom foi cancelada antes de gravar. */
async function cancelar(req, cupom, corpo = {}) {
	const ctx = require('./contexto');
	const estacao = require('./estacao');
	const filial = c.inteiro(corpo.empresa);
	await ctx.exigirAcesso(req, filial);
	const n = c.inteiro(cupom);
	if (!n) throw new regras.ErroPdv(422, 'campos_invalidos', 'Informe o número do cupom da Nextop.');
	const est = await estacao.daMaquina(req, filial);
	const serie = ctx.serieDaEstacao(est);
	const usuario = Number(req.userId) || 0;
	return b.emTransacao(null, async (t) => {
		const cp = await c.primeira(`SELECT ID, NOTA_FISCAL_ID FROM ${c.PRI()}.cupom_nextop WHERE CUPOM = :n AND USUARIO_ID = :u ${serie ? 'AND SERIE_ID = :serie' : ''} ORDER BY ID DESC LIMIT 1 FOR UPDATE`,
			{ n, u: usuario, serie: serie && serie.codigo }, t);
		if (!cp) throw new regras.ErroPdv(404, 'cupom_inexistente', `O cupom ${n} da Nextop não é seu ou não existe.`);
		if (Number(cp.NOTA_FISCAL_ID)) throw new regras.ErroPdv(409, 'cupom_com_venda', `O cupom ${n} da Nextop já tem a venda gravada: cancele o cupom pela lista de vendas.`);
		await c.executar(`UPDATE ${c.PRI()}.cupom_nextop SET CANCELADO = 'S' WHERE ID = :id`, { id: cp.ID }, t);
		await c.executar(`DELETE FROM ${c.PRI()}.cupom_aberto_nextop WHERE USUARIO_ID = :u AND TRIM(CUPOM_ID) = :n`, { u: usuario, n: String(n) }, t);
		await c.logDesktop(t, req, await c.apelidoDe(usuario, t), '5', `SAX PDV: INTEGRAR O CANCELAMENTO DA VENDA NEXTOP: ${n}`);
		return { cupom: n, cancelado: true };
	});
}

/**
 * Liga o cupom à nota gravada pela venda (dentro da transação da venda) e o tira dos abertos. Cupom que não é do
 * operador, da série da venda ou que já tem outra nota não é ligado (a venda grava assim mesmo; volta o aviso).
 */
async function ligarVenda(t, { serie, cupom, nota, usuario }) {
	const n = Math.trunc(Number(cupom) || 0);
	if (!n) return null;
	try {
		const cp = await c.primeira(`SELECT ID, NOTA_FISCAL_ID FROM ${c.PRI()}.cupom_nextop WHERE SERIE_ID = :serie AND CUPOM = :n ORDER BY ID DESC LIMIT 1 FOR UPDATE`, { serie, n }, t);
		if (!cp) return `O cupom ${n} da Nextop não foi reservado nesta série: a venda foi gravada sem ele.`;
		if (Number(cp.NOTA_FISCAL_ID) && Number(cp.NOTA_FISCAL_ID) !== Number(nota)) return `O cupom ${n} da Nextop já é de outra venda: a venda foi gravada sem ele.`;
		await c.executar(`UPDATE ${c.PRI()}.cupom_nextop SET NOTA_FISCAL_ID = :nota, CANCELADO = 'N' WHERE ID = :id`, { nota, id: cp.ID }, t);
		await c.executar(`DELETE FROM ${c.PRI()}.cupom_aberto_nextop WHERE USUARIO_ID = :u AND TRIM(CUPOM_ID) = :n`, { u: usuario, n: String(n) }, t);
		return null;
	} catch (e) {
		if (semEstrutura(e)) return null;
		throw e;
	}
}

/** Cancelamento do cupom emitido (venda cancelada depois de gravada): marca o cupom da nota como cancelado. */
async function cancelarDaNota(t, nota) {
	try {
		const cp = await c.primeira(`SELECT CUPOM FROM ${c.PRI()}.cupom_nextop WHERE NOTA_FISCAL_ID = :nota ORDER BY ID DESC LIMIT 1`, { nota }, t);
		if (!cp) return null;
		await c.executar(`UPDATE ${c.PRI()}.cupom_nextop SET CANCELADO = 'S' WHERE NOTA_FISCAL_ID = :nota`, { nota }, t);
		return Number(cp.CUPOM);
	} catch (e) {
		if (semEstrutura(e)) return null;
		throw e;
	}
}

/** Cupom da Nextop de uma nota (cupom impresso e cancelamento), ou 0. */
async function cupomDaNota(nota, t = null) {
	try {
		const cp = await c.primeira(`SELECT CUPOM FROM ${c.PRI()}.cupom_nextop WHERE NOTA_FISCAL_ID = :nota ORDER BY ID DESC LIMIT 1`, { nota }, t);
		return Number(cp && cp.CUPOM) || 0;
	} catch (e) {
		if (semEstrutura(e)) return 0;
		throw e;
	}
}

/** Valor do caixa enviado à Nextop na abertura e no fechamento: soma das espécies (como o CadMov_Caixa do desktop). */
function valorDoCaixa(saldos) {
	return regras.r2(Object.keys(caixaBalcao.ESPECIES).reduce((s, k) => s + (Number(saldos && saldos[k]) || 0), 0));
}

module.exports = {
	ESPECIES, MAX_RESERVA, numeroCaixa, parametro, ativa, especies, configuracao, caixaDaSessao, gravarCaixaDaSessao, caixaDaAbertura,
	abertosNaSessao, erroCupomAberto, reservar, cancelar, ligarVenda, cancelarDaNota, cupomDaNota, valorDoCaixa,
};
