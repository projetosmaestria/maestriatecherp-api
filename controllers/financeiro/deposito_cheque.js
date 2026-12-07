const helper = require('../../utils/helper.util');
const filiais = require('../../utils/filiais_usuario');
const auditoria = require('../../utils/auditoria');
const colunasGrid = require('../../utils/colunas_grid');
const parametros = require('../../utils/parametros_cliente');
const { ErroFiltro, catalogoPublico } = require('../../utils/filtro_avancado');
const b = require('../../services/financeiro/baixa/banco');
const cheques = require('../../services/financeiro/cheque_recebido');
const depositos = require('../../services/financeiro/deposito_cheque');

/*
 * Financeiro > Recebimentos > Depósitos de cheques (TForm_DepositoCheques do desktop): só a parte HTTP (permissão,
 * leitura da requisição, resposta e log). As regras ficam em services/financeiro/deposito_cheque.
 *
 *   GET    /deposito_cheque                 listagem + resumo por situação (126.01)
 *   GET    /deposito_cheque/filtros         catálogo do filtro avançado
 *   GET    /deposito_cheque/novo            o que o cadastro precisa: empresas, empresa do login, parâmetro da empresa no cheque (126.01)
 *   GET    /deposito_cheque/contas          contas para o depósito (126.01)
 *   GET    /deposito_cheque/cheques         cheques que podem entrar no depósito (126.01)
 *   GET    /deposito_cheque/relatorio       linhas do relatório (?detalhado=1 com os cheques) (126.07)
 *   GET    /deposito_cheque/:id             depósito com os cheques e o que pode ser feito (126.01)
 *   POST   /deposito_cheque                 novo (126.02; com efetuar: true, também 126.04)
 *   PUT    /deposito_cheque/:id             alterar (126.03; com efetuar: true, também 126.04)
 *   POST   /deposito_cheque/:id/efetuar     efetuar: crédito de cada cheque na conta (126.04)
 *   POST   /deposito_cheque/:id/estornar    estornar o depósito efetuado (126.05)
 *   DELETE /deposito_cheque/:ids            excluir, tudo ou nada (126.06)
 */

const PERMISSOES = {
	consultar: ['126.01', 'Acessar', 'consultar os depósitos de cheques'],
	novo: ['126.02', 'Novo', 'cadastrar depósitos de cheques'],
	alterar: ['126.03', 'Alterar', 'alterar depósitos de cheques'],
	efetuar: ['126.04', 'Efetuar', 'efetuar depósitos de cheques'],
	estornar: ['126.05', 'Estornar', 'estornar depósitos de cheques'],
	excluir: ['126.06', 'Excluir', 'excluir depósitos de cheques'],
	relatorios: ['126.07', 'Imprimir', 'emitir relatórios e exportar os depósitos de cheques'],
};
const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Movimentação &gt; Movimento de cheques &gt; 126 - Depósitos';

const LOG = {
	tabela: 'depositos', entidade: 'Depósito de cheques',
	rotulos: {
		situacao: 'Situação', data_deposito: 'Data do depósito', conta: 'Conta', plano: 'Plano financeiro', centro: 'Centro de custo', empresa: 'Empresa',
		historico: 'Histórico', valor_total: 'Valor total', cheques: 'Cheques',
	},
};
const LOG_CHEQUE = { tabela: 'cheques', entidade: 'Cheque recebido', rotulos: { situacao: 'Situação', conta_deposito: 'Conta do depósito', baixa: 'Data da baixa', lancamento: 'Lançamento do depósito' } };

async function permitido(req, res, chave) {
	const [codigo, funcao, acao] = PERMISSOES[chave];
	if (await helper.verificarPermissao(codigo, req.userId)) return true;
	res.status(403).json({
		message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar ${funcao} (${codigo})</small>`,
		permissao: codigo,
	});
	return false;
}

/** Quem é o usuário: empresas liberadas (null = todas) e regra das contas (supervisor/restrito: todas). */
async function acessoDe(req) {
	return {
		usuario: Number(req.userId) || 0, todos: helper.ehSupervisor(req.supervisor) || !!req.restrito,
		filiais: await filiais.permitidas(req), condicaoFilial: await filiais.condicao(req, 'C.FILIAL'),
	};
}

function responderErro(res, erro, contexto) {
	if (erro instanceof b.ErroBaixa) return res.status(erro.status).json({ message: erro.message, erros: erro.detalhes || [erro.message] });
	if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
	console.error(`Depósitos de cheques: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Não foi possível ${contexto}.` });
}

const codigoDe = (v) => Number(helper.verificarDecodificarPk(v)) || 0;
const codigosDe = (v) => String(v || '').split(',').map(codigoDe).filter((x) => x > 0);
const moeda = (v) => b.moeda(v);
const dataBr = (iso) => b.dataBr(iso);

const paraLog = (d) => d && ({
	situacao: d.situacao_texto, data_deposito: dataBr(d.data_deposito), conta: d.conta ? `${d.conta} - ${d.conta_nome}` : '', plano: d.plano_texto,
	centro: d.centro_texto, empresa: d.empresa, historico: d.historico, valor_total: `R$ ${moeda(d.valor_total)}`,
	cheques: (d.cheques_lista || []).map((c) => `nº ${c.numero}`).join(', '),
});
const rotulo = (d) => `depósito ${d.codigo} de ${dataBr(d.data_deposito)} na conta ${d.conta_nome} - R$ ${moeda(d.valor_total)}`;
const registrar = (req, acao, antes, depois, descricao) => auditoria.registrar(req, {
	...LOG, registroId: (depois || antes).codigo, acao, antes: paraLog(antes), depois: paraLog(depois), descricao,
});

/** Histórico de cada cheque que mudou com o depósito (aparece no histórico da tela do cheque). */
async function registrarCheques(req, mudancas, texto) {
	for (const m of mudancas) {
		await auditoria.registrar(req, { ...LOG_CHEQUE, registroId: m.codigo, acao: 'A', antes: m.antes, depois: m.depois, descricao: `cheque nº ${m.numero} ${texto}` });
	}
}

/** Antes/depois dos cheques de um depósito, para o log de cada cheque. */
function mudancasCheques(antes, depois) {
	const mapa = new Map();
	const foto = (c, d) => ({
		situacao: c.situacao_texto, conta_deposito: c.conta_deposito ? `${c.conta_deposito}${d && d.conta === c.conta_deposito ? ` - ${d.conta_nome}` : ''}` : '',
		baixa: c.situacao === 'D' && d ? dataBr(d.data_deposito) : '', lancamento: c.lancamento ? String(c.lancamento.id) : '',
	});
	for (const c of (antes ? antes.cheques_lista : [])) mapa.set(c.codigo, { codigo: c.codigo, numero: c.numero, antes: foto(c, antes), depois: null });
	for (const c of (depois ? depois.cheques_lista : [])) {
		const m = mapa.get(c.codigo) || { codigo: c.codigo, numero: c.numero, antes: { situacao: 'Em carteira', conta_deposito: '', baixa: '', lancamento: '' } };
		m.depois = foto(c, depois);
		mapa.set(c.codigo, m);
	}
	for (const m of mapa.values()) if (!m.depois) m.depois = { situacao: 'Em carteira', conta_deposito: '', baixa: '', lancamento: '' };
	return [...mapa.values()];
}

module.exports.index = async function (req, res) {
	if (!await permitido(req, res, 'consultar')) return;
	try {
		const catalogo = depositos.catalogo.colunas();
		const pedidas = req.query.colunas ? colunasGrid.colunasValidas(catalogo, req.query.colunas) : colunasGrid.colunasPadrao(catalogo);
		const extras = pedidas.filter((c) => catalogo[c].sql);
		res.json(await depositos.listar(req.query, await acessoDe(req), { extras }));
	} catch (erro) {
		responderErro(res, erro, 'carregar os depósitos de cheques');
	}
};

module.exports.relatorio = async function (req, res) {
	if (!await permitido(req, res, 'relatorios')) return;
	try {
		res.json(await depositos.relatorio(req.query, await acessoDe(req), { detalhado: req.query.detalhado === '1' }));
	} catch (erro) {
		responderErro(res, erro, 'montar o relatório de depósitos de cheques');
	}
};

/** O que o cadastro precisa: empresas liberadas, empresa do login e se o cheque tem empresa (filtro dos cheques). */
module.exports.novo = async function (req, res) {
	if (!await permitido(req, res, 'consultar')) return;
	try {
		const acesso = await acessoDe(req);
		const [empresa, empresaNoCheque] = await Promise.all([parametros.empresaDoLogin().catch(() => null), cheques.empresaNoCheque(null)]);
		const empresas = await b.consultar(`SELECT FILIAL AS filial, COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), TRIM(NOME_REDUZ)) AS nome FROM ${b.PRI()}.empresas
			WHERE IFNULL(ATIVO, 'S') = 'S' ${acesso.filiais ? (acesso.filiais.length ? `AND FILIAL IN (${acesso.filiais.map(Number).join(',')})` : 'AND 1 = 0') : ''} ORDER BY FILIAL`);
		const filialLogin = empresa ? Number(empresa.filial) || 0 : 0;
		res.json({
			hoje: b.agora().data, empresas, empresa_no_cheque: empresaNoCheque,
			filial_login: empresas.some((e) => Number(e.filial) === filialLogin) ? filialLogin : (empresas[0] ? Number(empresas[0].filial) : 0),
		});
	} catch (erro) {
		responderErro(res, erro, 'preparar o cadastro do depósito');
	}
};

module.exports.contas = async function (req, res) {
	if (!await permitido(req, res, 'consultar')) return;
	try {
		res.json(await cheques.contas({
			texto: req.query.texto, caixa: false, limite: parseInt(req.query.limit, 10) || 50, deslocamento: parseInt(req.query.offset, 10) || 0,
		}, await acessoDe(req)));
	} catch (erro) {
		responderErro(res, erro, 'carregar as contas');
	}
};

module.exports.cheques = async function (req, res) {
	if (!await permitido(req, res, 'consultar')) return;
	try {
		res.json(await depositos.chequesDisponiveis({ ...req.query, deposito: codigoDe(req.query.deposito) }, await acessoDe(req)));
	} catch (erro) {
		responderErro(res, erro, 'carregar os cheques em carteira');
	}
};

module.exports.read = async function (req, res) {
	if (!await permitido(req, res, 'consultar')) return;
	try {
		const d = await depositos.ler(codigoDe(req.params.id), await acessoDe(req));
		if (!d) return res.status(404).json({ message: 'Depósito não encontrado.' });
		res.json({ ...d, historico_id: helper.verificarCodificarPk(d.codigo) });
	} catch (erro) {
		responderErro(res, erro, 'carregar o depósito');
	}
};

/** Texto do que a gravação lançou (log e mensagem da tela). */
function resumoEfeitos(e) {
	const partes = [];
	if (e.cheques_incluidos && e.cheques_incluidos.length) partes.push(`${e.cheques_incluidos.length} cheque(s) incluído(s)`);
	if (e.cheques_retirados && e.cheques_retirados.length) partes.push(`${e.cheques_retirados.length} cheque(s) retirado(s)`);
	if (e.lancamentos) partes.push(`${e.lancamentos.length} crédito(s) lançado(s) na conta, total de R$ ${moeda(e.valor_lancado)}`);
	if (e.estornados) partes.push(`${e.estornados.length} lançamento(s) excluído(s) da conta, total de R$ ${moeda(e.valor_estornado)}`);
	return partes.join('; ');
}

const corpoDe = (req) => ({ ...(req.body || {}), conta: codigoDe((req.body || {}).conta) });

module.exports.create = async function (req, res) {
	if (!await permitido(req, res, 'novo')) return;
	const efetuar = !!(req.body && req.body.efetuar);
	if (efetuar && !await permitido(req, res, 'efetuar')) return;
	try {
		const { depois, efeitos } = await depositos.novo(corpoDe(req), await acessoDe(req), { efetuar });
		const detalhe = resumoEfeitos(efeitos);
		await registrar(req, 'I', null, depois, `${rotulo(depois)} cadastrado${efetuar ? ' e efetuado' : ''}${detalhe ? `: ${detalhe}` : ''}`);
		await registrarCheques(req, mudancasCheques(null, depois), `incluído no depósito ${depois.codigo}${efetuar ? ' (efetuado)' : ''}`);
		res.status(201).json({ ...depois, efeitos, message: `Depósito ${depois.codigo} gravado${efetuar ? ' e efetuado' : ' (a efetuar)'}: ${detalhe}.` });
	} catch (erro) {
		responderErro(res, erro, 'gravar o depósito');
	}
};

module.exports.update = async function (req, res) {
	if (!await permitido(req, res, 'alterar')) return;
	const efetuar = !!(req.body && req.body.efetuar);
	if (efetuar && !await permitido(req, res, 'efetuar')) return;
	try {
		const { antes, depois, efeitos } = await depositos.alterar(codigoDe(req.params.id), corpoDe(req), await acessoDe(req), { efetuar });
		const detalhe = resumoEfeitos(efeitos);
		await registrar(req, 'A', antes, depois, `${rotulo(depois)}${efetuar ? ' (efetuado)' : ''}${detalhe ? `: ${detalhe}` : ''}`);
		await registrarCheques(req, mudancasCheques(antes, depois), `no depósito ${depois.codigo} alterado`);
		res.json({ ...depois, efeitos, message: `Depósito ${depois.codigo} alterado${efetuar ? ' e efetuado' : ''}${detalhe ? `: ${detalhe}` : ''}.` });
	} catch (erro) {
		responderErro(res, erro, 'alterar o depósito');
	}
};

function operacao(chave, rotina, verbo) {
	return async function (req, res) {
		if (!await permitido(req, res, chave)) return;
		try {
			const { antes, depois, efeitos } = await rotina(codigoDe(req.params.id), await acessoDe(req));
			const detalhe = resumoEfeitos(efeitos);
			await registrar(req, 'A', antes, depois, `${rotulo(depois)} ${verbo}${detalhe ? `: ${detalhe}` : ''}`);
			await registrarCheques(req, mudancasCheques(antes, depois), `com o depósito ${depois.codigo} ${verbo}`);
			res.json({ ...depois, efeitos, message: `Depósito ${depois.codigo} ${verbo}${detalhe ? `: ${detalhe}` : ''}.` });
		} catch (erro) {
			responderErro(res, erro, `registrar: depósito ${verbo}`);
		}
	};
}

module.exports.efetuar = operacao('efetuar', depositos.efetuar, 'efetuado');
module.exports.estornar = operacao('estornar', depositos.estornar, 'estornado');

module.exports.delete = async function (req, res) {
	if (!await permitido(req, res, 'excluir')) return;
	try {
		const excluidos = await depositos.excluir(codigosDe(req.params.id), await acessoDe(req));
		for (const d of excluidos) {
			await registrar(req, 'E', d, null, `${rotulo(d)} (cheques de volta para a carteira)`);
			await registrarCheques(req, mudancasCheques(d, null), `de volta para a carteira (depósito ${d.codigo} excluído)`);
		}
		res.json({ message: `${excluidos.length} depósito(s) excluído(s); os cheques voltaram para a carteira.`, excluidos: excluidos.map((d) => d.codigo) });
	} catch (erro) {
		responderErro(res, erro, 'excluir os depósitos');
	}
};

/** GET /deposito_cheque/filtros — campos, operadores, opções das listas e filtros prontos do filtro avançado. */
module.exports.filtros = function (req, res) {
	try {
		const c = depositos.catalogo;
		const campos = catalogoPublico(c.campos()).map((campo) => (campo.campo === 'situacao' ? { ...campo, opcoes: c.OPCOES_SITUACAO } : campo));
		res.json({ campos, atalhos: c.ATALHOS, situacoes: c.OPCOES_SITUACAO });
	} catch (erro) {
		responderErro(res, erro, 'carregar os filtros avançados');
	}
};
