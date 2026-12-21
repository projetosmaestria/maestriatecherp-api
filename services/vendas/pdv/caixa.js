const auditoria = require('../../../utils/auditoria');
const helper = require('../../../utils/helper.util');
const caixa = require('../../financeiro/caixa_balcao');
const b = require('../../financeiro/baixa/banco');
const contasAcesso = require('../../financeiro/contas_acesso');
const c = require('../conferencia/comum');
const ctx = require('./contexto');
const estacao = require('./estacao');
const autorizacao = require('./autorizacao');
const regras = require('./regras');
const nextop = require('./nextop');

/*
 * Caixa no SAX PDV (etapa 3, decisões de 19/12/2026): abrir o caixa da estação (com o fundo de troco opcional),
 * sangria (caixa → conta) e suprimento (conta → caixa) com a conta escolhida pelo operador, e fechamento cego (o
 * operador informa só o dinheiro contado, sem ver o saldo; financeiro.pdv_fechamento). Tudo pelo serviço de
 * caixa/balcão (services/financeiro/caixa_balcao.js), o mesmo do Movimento de caixa do SAX Web e do desktop
 * (TransferParcial.pas = sangria, Transfer_ContaCaixa.pas = suprimento).
 *
 * Permissões: 156.01 abrir/fechar, 156.04 sangria, 156.05 suprimento (o fundo de troco é um suprimento); sem elas, a
 * senha do supervisor (token de uso único, como na venda). Saldos e a diferença do fechamento só com a 156.03.
 */

// baixas-somente-leitura: rótulo do log de auditoria (a gravação do caixa é do serviço caixa_balcao)
const LOG = {
	tabela: 'mov_caixa', entidade: 'Caixa',
	rotulos: { abertura: 'Abertura', transferencia: 'Transferência', fechamento: 'Fechamento', situacao: 'Situação' },
};

/** Erro do serviço de caixa (ErroBaixa) → erro do PDV com código estável. */
function traduzir(e, codigo = 'caixa_recusado') {
	if (e instanceof b.ErroBaixa) return new regras.ErroPdv(e.status, codigo, e.message, e.detalhes || {});
	return e;
}

async function exigir(req, liberadas, codigo, acao) {
	if (liberadas.has(codigo) || (await c.temPermissao(req, codigo))) return;
	const nome = await c.nomePermissao(codigo);
	throw new regras.ErroPdv(403, regras.AUTORIZAVEIS[codigo] ? 'precisa_autorizacao' : 'sem_permissao',
		`Sem permissão para ${acao}. Peça a senha do supervisor ou a liberação em Cadastros > Colaboradores > Configurar Permissões > ${nome} (${codigo}).`,
		{ permissao: codigo });
}

const supervisor = (req) => !!(req.restrito || helper.ehSupervisor(req.supervisor));
const veSaldos = async (req) => c.temPermissao(req, '156.03');

/** Empresa liberada, 020.01 e a estação desta máquina configurada com o caixa. */
async function base(req, filialCorpo) {
	const filial = c.inteiro(filialCorpo);
	await ctx.exigirAcesso(req, filial);
	req.origemAuditoria = 'SAX_PDV';
	const est = await estacao.daMaquina(req, filial);
	if (!est) throw new regras.ErroPdv(422, 'estacao_nao_configurada', 'Esta estação ainda não foi configurada (F12 > Configurar a estação).');
	if (!est.caixa) throw new regras.ErroPdv(422, 'sem_caixa_estacao', 'A estação não tem o caixa configurado (F12 > Configurar a estação).');
	return { filial, est };
}

/** Sessão aberta do operador, que precisa ser a do caixa da estação. */
async function sessaoDaEstacao(req, est, t = null) {
	const s = await caixa.abertaDoUsuario(t, req.userId, { travar: !!t });
	if (!s) throw new regras.ErroPdv(422, 'caixa_fechado', 'Seu caixa está fechado (F12 > Abrir o caixa).');
	if (Number(s.caixa) !== est.caixa.codigo) {
		throw new regras.ErroPdv(422, 'caixa_de_outra_estacao', `O caixa aberto (${s.caixa_nome}) não é o desta estação (${est.caixa.nome}).`);
	}
	return s;
}

function valor(v, rotulo) {
	const n = regras.r2(v);
	if (!(n > 0)) throw new regras.ErroPdv(422, 'campos_invalidos', `Informe o valor ${rotulo}.`);
	return n;
}

async function plano() {
	const p = await caixa.planoPadraoTransferencias(null);
	if (!p) throw new regras.ErroPdv(422, 'sem_plano_transferencias', 'Falta o plano financeiro das transferências (Parâmetros do sistema > Transferências).');
	return p;
}

/** Conta escolhida pelo operador (não caixa, liberada a ele). */
function conta(corpo) {
	const n = c.inteiro(corpo.conta);
	if (!n) throw new regras.ErroPdv(422, 'campos_invalidos', 'Escolha a conta.');
	return n;
}

const permitida = (req) => (x) => contasAcesso.visivel(req, x);

async function registrar(req, sessao, acao, depois, descricao) {
	await auditoria.registrar(req, { ...LOG, registroId: sessao, acao, antes: {}, depois, descricao }).catch((e) => console.error('Log do caixa do PDV', e && e.message));
}

/** GET /pdv/caixa?empresa= — caixa da estação, a sessão aberta do operador e, com a 156.03, os saldos. */
async function situacao(req, query = {}) {
	const { est } = await base(req, query.empresa);
	const s = await caixa.abertaDoUsuario(null, req.userId);
	const saldos = s && (await veSaldos(req)) ? await caixa.saldosDaSessao(null, s.id) : null;
	return {
		caixa_estacao: est.caixa,
		sessao: s ? { id: s.id, caixa: Number(s.caixa), nome: s.caixa_nome, aberto_em: `${c.dataSql(s.data_abertura) || s.data_abertura} ${s.hora_abertura || ''}`.trim(), da_estacao: Number(s.caixa) === est.caixa.codigo } : null,
		saldos,
		permissoes: {
			abrir_fechar: await c.temPermissao(req, '156.01'), sangria: await c.temPermissao(req, '156.04'),
			suprimento: await c.temPermissao(req, '156.05'), saldos: !!saldos || (await veSaldos(req)),
		},
	};
}

/** GET /pdv/caixa/contas?empresa= — contas para a sangria e o suprimento: não caixa, ativas, liberadas ao operador. */
async function contas(req, query = {}) {
	const { filial } = await base(req, query.empresa);
	const cond = await contasAcesso.condicaoCompleta(req, 'C');
	const linhas = await b.consultar(`SELECT C.CODIGO AS codigo, TRIM(C.NOME) AS nome, C.FILIAL AS filial
		FROM ${b.FIN()}.ct_mvto C WHERE C.TIPO_CONTA <> 'C' AND COALESCE(C.ATIVA, 'S') <> 'N' ${cond}
		ORDER BY IF(C.FILIAL = :filial, 0, 1), C.NOME`, { filial });
	return { contas: linhas.map((l) => ({ codigo: Number(l.codigo), nome: c.texto(l.nome) })) };
}

/**
 * POST /pdv/caixa/abrir — { empresa, fundo_troco, conta, historico, nextop_caixa, autorizacoes }: abre o caixa da
 * estação. Com a Nextop ativa, o caixa da Nextop (o informado ou o da estação) é obrigatório e vai para a sessão.
 */
async function abrir(req, corpo = {}) {
	const { filial, est } = await base(req, corpo.empresa);
	const caixaNextop = await nextop.caixaDaAbertura(filial, est, corpo.nextop_caixa);
	const lidas = autorizacao.ler(req, corpo.autorizacoes);
	const liberadas = new Set(lidas.keys());
	await exigir(req, liberadas, '156.01', 'abrir o caixa');
	const fundo = regras.r2(corpo.fundo_troco);
	if (fundo < 0) throw new regras.ErroPdv(422, 'campos_invalidos', 'O fundo de troco não pode ser negativo.');
	let origem = 0;
	let p = 0;
	if (fundo > 0) {
		await exigir(req, liberadas, '156.05', 'lançar o fundo de troco (suprimento)');
		origem = conta(corpo);
		p = await plano();
	}
	let r;
	try {
		r = await b.emTransacao(null, async (t) => {
			const autorizadores = await autorizacao.consumir(t, lidas);
			const s = await caixa.abrir(t, { usuario: req.userId, caixa: est.caixa.codigo, todos: supervisor(req) });
			if (caixaNextop) await nextop.gravarCaixaDaSessao(t, s.id, caixaNextop);
			const sup = fundo > 0 ? await caixa.transferirContaParaCaixa(t, {
				sessao: s.id, conta: origem, valor: fundo, plano: p, historico: `Fundo de troco (MaestriaTech PDV ${est.descricao || est.nome})`, permitida: permitida(req),
			}) : null;
			return { s, sup, autorizadores };
		});
	} catch (e) {
		throw traduzir(e);
	}
	await registrar(req, r.s.id, 'I', { abertura: `aberto no MaestriaTech PDV ${est.nome}${r.sup ? `, fundo de troco R$ ${b.moeda(fundo)} da conta ${r.sup.conta.nome}` : ''}` }, 'caixa aberto no MaestriaTech PDV');
	if (r.sup) await auditoria.logDesktop(req, '5', `MaestriaTech PDV: FUNDO DE TROCO - ${r.sup.log}`);
	return {
		sessao: { id: r.s.id, caixa: Number(r.s.caixa), nome: r.s.caixa_nome },
		fundo_troco: fundo, autorizado_por: r.autorizadores,
		// Nextop: a estação manda a abertura do caixa (valor do caixa = soma das espécies da sessão, como o desktop)
		...(caixaNextop ? { nextop: { caixa: caixaNextop, valor: nextop.valorDoCaixa(await caixa.saldosDaSessao(null, r.s.id)) } } : {}),
	};
}

/** Sangria (caixa → conta) e suprimento (conta → caixa). */
async function movimentar(req, corpo, tipo) {
	const { est } = await base(req, corpo.empresa);
	const sangria = tipo === 'sangria';
	const permissao = sangria ? '156.04' : '156.05';
	await sessaoDaEstacao(req, est); // caixa fechado avisa antes de pedir a senha do supervisor
	const lidas = autorizacao.ler(req, corpo.autorizacoes);
	await exigir(req, new Set(lidas.keys()), permissao, sangria ? 'fazer sangria' : 'fazer suprimento');
	const v = valor(corpo.valor, sangria ? 'da sangria' : 'do suprimento');
	const destino = conta(corpo);
	const p = await plano();
	const memo = c.cortar(c.texto(corpo.historico), 200);
	const historico = `${sangria ? 'Sangria' : 'Suprimento'} (MaestriaTech PDV ${est.descricao || est.nome})${memo ? `. ${memo}` : ''}`;
	let r;
	try {
		r = await b.emTransacao(null, async (t) => {
			const autorizadores = await autorizacao.consumir(t, lidas);
			const s = await sessaoDaEstacao(req, est, t);
			const dados = { sessao: s.id, conta: destino, valor: v, plano: p, historico, permitida: permitida(req) };
			const mov = sangria ? await caixa.transferirCaixaParaConta(t, dados) : await caixa.transferirContaParaCaixa(t, dados);
			return { s, mov, autorizadores };
		});
	} catch (e) {
		// Fechamento cego: sem a 156.03, a recusa da sangria não mostra o saldo do caixa
		if (e instanceof b.ErroBaixa && /saldo em dinheiro/i.test(e.message) && !(await veSaldos(req))) {
			throw new regras.ErroPdv(422, 'sangria_acima_do_caixa', 'O valor passa do dinheiro que há no caixa.');
		}
		throw traduzir(e);
	}
	const texto = sangria ? `sangria de R$ ${b.moeda(v)} para a conta ${r.mov.conta.nome}` : `suprimento de R$ ${b.moeda(v)} da conta ${r.mov.conta.nome}`;
	await registrar(req, r.s.id, 'A', { transferencia: texto }, `${texto} (MaestriaTech PDV)`);
	await auditoria.logDesktop(req, '5', `MaestriaTech PDV: ${sangria ? 'SANGRIA' : 'SUPRIMENTO'} - ${r.mov.log}`);
	return {
		sessao: r.s.id, valor: v, conta: { codigo: r.mov.conta.codigo, nome: r.mov.conta.nome }, autorizado_por: r.autorizadores,
		...((await veSaldos(req)) ? { saldos: r.mov.saldos } : {}),
	};
}

/**
 * POST /pdv/caixa/fechar — { empresa, dinheiro, autorizacoes }: fechamento cego. Fecha a sessão (saldos gravados pelo
 * serviço de caixa) e guarda o dinheiro contado × o calculado em pdv_fechamento. A diferença só volta com a 156.03.
 */
async function fechar(req, corpo = {}) {
	const { filial, est } = await base(req, corpo.empresa);
	const aberta = await sessaoDaEstacao(req, est);
	// Nextop: o desktop não fecha o caixa com cupom aberto (CadMov_Caixa.btnFecharCaixaClick)
	const comNextop = await nextop.ativa(filial);
	if (comNextop) {
		const abertos = await nextop.abertosNaSessao(aberta.id);
		if (abertos.length) throw nextop.erroCupomAberto(abertos, req.userId);
	}
	const lidas = autorizacao.ler(req, corpo.autorizacoes);
	await exigir(req, new Set(lidas.keys()), '156.01', 'fechar o caixa');
	if (corpo.dinheiro === undefined || corpo.dinheiro === null || corpo.dinheiro === '' || regras.num(corpo.dinheiro) < 0) {
		throw new regras.ErroPdv(422, 'campos_invalidos', 'Informe o dinheiro contado na gaveta (zero se não houver).');
	}
	const informado = regras.r2(corpo.dinheiro);
	let r;
	try {
		r = await b.emTransacao(null, async (t) => {
			const autorizadores = await autorizacao.consumir(t, lidas);
			const s = await sessaoDaEstacao(req, est, t);
			const f = await caixa.fechar(t, { sessao: s.id });
			const valorNextop = nextop.valorDoCaixa(f.saldos);
			const calculado = regras.r2(f.saldos.dinheiro);
			const diferenca = regras.r2(informado - calculado);
			await b.executar(`INSERT INTO ${b.FIN()}.pdv_fechamento (SESSAO_ID, ESTACAO_ID, DINHEIRO_CALCULADO, DINHEIRO_INFORMADO, DIFERENCA, USUARIO_ID, FECHADO_EM)
				VALUES (:sessao, :estacao, :calculado, :informado, :diferenca, :usuario, NOW())
				ON DUPLICATE KEY UPDATE ESTACAO_ID = VALUES(ESTACAO_ID), DINHEIRO_CALCULADO = VALUES(DINHEIRO_CALCULADO), DINHEIRO_INFORMADO = VALUES(DINHEIRO_INFORMADO),
					DIFERENCA = VALUES(DIFERENCA), USUARIO_ID = VALUES(USUARIO_ID), FECHADO_EM = VALUES(FECHADO_EM)`,
			{ sessao: s.id, estacao: est.id, calculado, informado, diferenca, usuario: Number(req.userId) || 0 }, t);
			return { s, calculado, diferenca, autorizadores, valorNextop };
		});
	} catch (e) {
		if (e && /pdv_fechamento/.test(String(e.message || '')) && c.tabelaNaoExiste(e)) {
			throw new regras.ErroPdv(503, 'sem_script', 'Esta base ainda não tem a tabela do fechamento do PDV. Peça ao suporte para aplicar o script do banco (script_pdv.sql).');
		}
		throw traduzir(e);
	}
	const dif = r.diferenca === 0 ? 'sem diferença' : `diferença de R$ ${b.moeda(r.diferenca)}`;
	await registrar(req, r.s.id, 'A', {
		situacao: 'Fechado', fechamento: `fechamento cego no MaestriaTech PDV ${est.nome}: informado R$ ${b.moeda(informado)}, calculado R$ ${b.moeda(r.calculado)}, ${dif}`,
	}, 'fechamento cego no MaestriaTech PDV');
	await auditoria.logDesktop(req, '5', `MaestriaTech PDV: FECHAMENTO CEGO DO CAIXA ${r.s.id}/${r.s.caixa_nome} - INFORMADO R$ ${b.moeda(informado)}; CALCULADO R$ ${b.moeda(r.calculado)}; DIFERENCA R$ ${b.moeda(r.diferenca)}`);
	const ve = await veSaldos(req);
	return {
		fechado: true, sessao: r.s.id, informado, autorizado_por: r.autorizadores,
		...(ve ? { calculado: r.calculado, diferenca: r.diferenca } : {}),
		// Nextop: o fechamento do caixa vai com o valor total da sessão (como o desktop); a tela não o mostra
		...(comNextop ? { nextop: { valor: r.valorNextop } } : {}),
	};
}

/**
 * Gaveta aberta (etapa 4): na venda com dinheiro ou pelo F12. Não pede permissão (como a gaveta do desktop), mas fica
 * no log do desktop com o operador, a estação e o motivo.
 */
async function gaveta(req, corpo = {}) {
	const { est } = await base(req, corpo.empresa);
	const motivo = c.cortar(c.texto(corpo.motivo), 100) || 'pelo menu do caixa';
	await auditoria.logDesktop(req, '5', `MaestriaTech PDV: GAVETA ABERTA NA ESTACAO ${est.descricao || est.nome} - ${motivo}`);
	return { registrada: true };
}

module.exports = {
	situacao, contas, abrir, fechar, gaveta, base, sessaoDaEstacao,
	sangria: (req, corpo) => movimentar(req, corpo || {}, 'sangria'),
	suprimento: (req, corpo) => movimentar(req, corpo || {}, 'suprimento'),
};
