const helper = require('../../utils/helper.util');
const filiais = require('../../utils/filiais_usuario');
const auditoria = require('../../utils/auditoria');
const colunasGrid = require('../../utils/colunas_grid');
const parametros = require('../../utils/parametros_cliente');
const { ErroFiltro, catalogoPublico } = require('../../utils/filtro_avancado');
const b = require('../../services/financeiro/baixa/banco');
const cheques = require('../../services/financeiro/cheque_recebido');
const descontos = require('../../services/financeiro/desconto_cheque');
const { permiteRetroativo } = require('../../services/financeiro/desconto_cheque/gravacao');

/*
 * Financeiro > Movimento de cheques > Descontos de cheques (TForm_DescCheques do desktop): só a parte HTTP (permissão,
 * leitura da requisição, resposta e log). As regras ficam em services/financeiro/desconto_cheque.
 *
 *   GET    /desconto_cheque                 listagem + resumo por situação (128.01)
 *   GET    /desconto_cheque/filtros         catálogo do filtro avançado
 *   GET    /desconto_cheque/novo            o que o cadastro precisa: empresas, empresa do login, cliente padrão, parâmetro de data retroativa (128.01)
 *   GET    /desconto_cheque/contas          contas para o desconto (128.01)
 *   GET    /desconto_cheque/cheques         cheques que podem entrar no desconto (128.01)
 *   GET    /desconto_cheque/relatorio       descontos com os cheques para o relatório "Visualizar..." (128.07)
 *   GET    /desconto_cheque/:id             desconto com os cheques, entradas, pagamentos e o que pode ser feito (128.01)
 *   POST   /desconto_cheque                 novo (128.02; com efetuar: true, também 128.04)
 *   PUT    /desconto_cheque/:id             alterar (128.03; com efetuar: true, também 128.04)
 *   POST   /desconto_cheque/:id/efetuar     efetuar (128.04)
 *   POST   /desconto_cheque/:id/estornar    estornar o desconto efetuado (128.05)
 *   DELETE /desconto_cheque/:ids            excluir, tudo ou nada (128.06)
 */

const PERMISSOES = {
	consultar: ['128.01', 'Acessar', 'consultar os descontos de cheques'],
	novo: ['128.02', 'Novo', 'cadastrar descontos de cheques'],
	alterar: ['128.03', 'Alterar', 'alterar descontos de cheques'],
	efetuar: ['128.04', 'Efetuar', 'efetuar descontos de cheques'],
	estornar: ['128.05', 'Estornar', 'estornar descontos de cheques'],
	excluir: ['128.06', 'Excluir', 'excluir descontos de cheques'],
	relatorios: ['128.07', 'Imprimir', 'emitir relatórios e exportar os descontos de cheques'],
};
const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Movimentação &gt; Movimento de cheques &gt; 128 - Descontos';

const LOG = {
	tabela: 'desc_cheques', entidade: 'Desconto de cheques',
	rotulos: {
		situacao: 'Situação', data_desconto: 'Data do desconto', data_efetivacao: 'Data da efetivação', empresa: 'Empresa', conta: 'Conta', fornecedor: 'Fornecedor',
		cliente: 'Cliente dos cheques de entrada', plano_dinheiro: 'Plano do dinheiro', plano_juros: 'Plano dos juros', plano_iof: 'Plano do IOF',
		plano_tarifas: 'Plano das outras tarifas', centro: 'Centro de custo', historico: 'Histórico', total_cheques: 'Total dos cheques', juros: 'Juros',
		iof: 'IOF', tarifas: 'Outras tarifas', dinheiro: 'Valor em dinheiro', entrada: 'Cheques de entrada', cheques: 'Cheques',
	},
};
const LOG_CHEQUE = { tabela: 'cheques', entidade: 'Cheque recebido', rotulos: { situacao: 'Situação', conta_desconto: 'Conta do desconto', juros: 'Juros do desconto', lancamento: 'Lançamento do desconto' } };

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
	console.error(`Descontos de cheques: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Não foi possível ${contexto}.` });
}

const codigoDe = (v) => Number(helper.verificarDecodificarPk(v)) || 0;
const codigosDe = (v) => String(v || '').split(',').map(codigoDe).filter((x) => x > 0);
const moeda = (v) => b.moeda(v);
const dataBr = (iso) => b.dataBr(iso);

const paraLog = (d) => d && ({
	situacao: d.situacao_texto, data_desconto: dataBr(d.data_desconto), data_efetivacao: dataBr(d.data_efetivacao), empresa: d.empresa,
	conta: d.conta ? `${d.conta} - ${d.conta_nome}` : '', fornecedor: d.fornecedor ? `${d.fornecedor} - ${d.fornecedor_nome}` : '',
	cliente: d.cliente ? `${d.cliente} - ${d.cliente_nome}` : '', plano_dinheiro: d.plano_dinheiro_texto || '', plano_juros: d.plano_juros_texto || '',
	plano_iof: d.plano_iof_texto || '', plano_tarifas: d.plano_tarifas_texto || '', centro: d.centro_texto, historico: d.historico,
	total_cheques: `R$ ${moeda(d.totais ? d.totais.cheques : d.total_cheques)}`, juros: `R$ ${moeda(d.totais ? d.totais.juros : d.juros)}`, iof: `R$ ${moeda(d.iof)}`,
	tarifas: `R$ ${moeda(d.tarifas)}`, dinheiro: `R$ ${moeda(d.dinheiro)}`, entrada: (d.entradas || []).map((e) => `nº ${e.numero} R$ ${moeda(e.valor)}`).join(', '),
	cheques: (d.cheques_lista || []).map((c) => `nº ${c.numero} (juros R$ ${moeda(c.valor_juros)})`).join(', '),
});
const rotulo = (d) => `desconto ${d.codigo} de ${dataBr(d.data_desconto)} na conta ${d.conta_nome} - R$ ${moeda(d.totais ? d.totais.cheques : d.total_cheques)}`;
const registrar = (req, acao, antes, depois, descricao) => auditoria.registrar(req, {
	...LOG, registroId: (depois || antes).codigo, acao, antes: paraLog(antes), depois: paraLog(depois), descricao,
});

/** Logs do desktop (tabela log) dos pagamentos dos encargos gerados ao efetuar. */
async function gravarLogs(req, efeitos) {
	for (const [acao, texto] of (efeitos && efeitos.logs) || []) await auditoria.logDesktop(req, acao, texto);
}

/** Histórico de cada cheque que mudou com o desconto (aparece no histórico da tela do cheque). */
async function registrarCheques(req, mudancas, texto) {
	for (const m of mudancas) {
		if (JSON.stringify(m.antes) === JSON.stringify(m.depois)) continue;
		await auditoria.registrar(req, { ...LOG_CHEQUE, registroId: m.codigo, acao: 'A', antes: m.antes, depois: m.depois, descricao: `cheque nº ${m.numero} ${texto}` });
	}
}

const CARTEIRA = { situacao: 'Em carteira', conta_desconto: '', juros: '', lancamento: '' };

/** Antes/depois dos cheques de um desconto, para o log de cada cheque. */
function mudancasCheques(antes, depois) {
	const mapa = new Map();
	const foto = (c, d) => ({
		situacao: c.situacao_texto, conta_desconto: c.conta_desconto ? `${c.conta_desconto}${d && d.conta === c.conta_desconto ? ` - ${d.conta_nome}` : ''}` : '',
		juros: `R$ ${moeda(c.valor_juros)}`, lancamento: c.lancamento ? String(c.lancamento.id) : '',
	});
	for (const c of (antes ? antes.cheques_lista : [])) if (!c.cancelado) mapa.set(c.codigo, { codigo: c.codigo, numero: c.numero, antes: foto(c, antes), depois: null });
	for (const c of (depois ? depois.cheques_lista : [])) {
		if (c.cancelado) continue;
		const m = mapa.get(c.codigo) || { codigo: c.codigo, numero: c.numero, antes: CARTEIRA };
		m.depois = foto(c, depois);
		mapa.set(c.codigo, m);
	}
	for (const m of mapa.values()) if (!m.depois) m.depois = CARTEIRA;
	return [...mapa.values()];
}

module.exports.index = async function (req, res) {
	if (!await permitido(req, res, 'consultar')) return;
	try {
		const catalogo = descontos.catalogo.colunas();
		const pedidas = req.query.colunas ? colunasGrid.colunasValidas(catalogo, req.query.colunas) : colunasGrid.colunasPadrao(catalogo);
		const extras = pedidas.filter((c) => catalogo[c].sql);
		res.json(await descontos.listar({ ...req.query, fornecedor: codigoDe(req.query.fornecedor) }, await acessoDe(req), { extras }));
	} catch (erro) {
		responderErro(res, erro, 'carregar os descontos de cheques');
	}
};

module.exports.relatorio = async function (req, res) {
	if (!await permitido(req, res, 'relatorios')) return;
	try {
		res.json(await descontos.relatorio({ ...req.query, fornecedor: codigoDe(req.query.fornecedor), codigos: codigosDe(req.query.codigos).join(',') }, await acessoDe(req)));
	} catch (erro) {
		responderErro(res, erro, 'montar o relatório de descontos de cheques');
	}
};

/** O que o cadastro precisa: empresas liberadas (com o cliente padrão de cada uma), empresa do login e o parâmetro de data retroativa. */
module.exports.novo = async function (req, res) {
	if (!await permitido(req, res, 'consultar')) return;
	try {
		const acesso = await acessoDe(req);
		const empresa = await parametros.empresaDoLogin().catch(() => null);
		const empresas = await b.consultar(`SELECT E.FILIAL AS filial, COALESCE(NULLIF(TRIM(E.NOME_FANTASIA), ''), TRIM(E.NOME_REDUZ)) AS nome,
				IFNULL(E.CLIENTE_PADRAO, 0) AS cliente_padrao, TRIM(C.NOME) AS cliente_padrao_nome
			FROM ${b.PRI()}.empresas E LEFT JOIN ${b.PUB()}.cad_clie C ON C.CODIGO = E.CLIENTE_PADRAO AND E.CLIENTE_PADRAO > 0
			WHERE IFNULL(E.ATIVO, 'S') = 'S' ${acesso.filiais ? (acesso.filiais.length ? `AND E.FILIAL IN (${acesso.filiais.map(Number).join(',')})` : 'AND 1 = 0') : ''} ORDER BY E.FILIAL`);
		const filialLogin = empresa ? Number(empresa.filial) || 0 : 0;
		res.json({
			hoje: b.agora().data, retroativo: await permiteRetroativo(null), limite_compensacao: descontos.calculo.LIMITE_COMPENSACAO,
			empresas: empresas.map((e) => ({
				filial: Number(e.filial), nome: e.nome, cliente_padrao: Number(e.cliente_padrao) || 0, cliente_padrao_nome: e.cliente_padrao_nome || '',
				cliente_padrao_id: Number(e.cliente_padrao) ? helper.verificarCodificarPk(Number(e.cliente_padrao)) : '',
			})),
			filial_login: empresas.some((e) => Number(e.filial) === filialLogin) ? filialLogin : (empresas[0] ? Number(empresas[0].filial) : 0),
		});
	} catch (erro) {
		responderErro(res, erro, 'preparar o cadastro do desconto');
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
		res.json(await descontos.chequesDisponiveis({ ...req.query, desconto: codigoDe(req.query.desconto) }, await acessoDe(req)));
	} catch (erro) {
		responderErro(res, erro, 'carregar os cheques em carteira');
	}
};

const comIds = (d) => ({
	...d, historico_id: helper.verificarCodificarPk(d.codigo),
	fornecedor_id: d.fornecedor ? helper.verificarCodificarPk(d.fornecedor) : '', cliente_id: d.cliente ? helper.verificarCodificarPk(d.cliente) : '',
});

module.exports.read = async function (req, res) {
	if (!await permitido(req, res, 'consultar')) return;
	try {
		const d = await descontos.ler(codigoDe(req.params.id), await acessoDe(req));
		if (!d) return res.status(404).json({ message: 'Desconto de cheques não encontrado.' });
		res.json(comIds(d));
	} catch (erro) {
		responderErro(res, erro, 'carregar o desconto');
	}
};

/** Texto do que a gravação lançou (log e mensagem da tela). */
function resumoEfeitos(e) {
	const partes = [];
	if (e.cheques_incluidos && e.cheques_incluidos.length) partes.push(`${e.cheques_incluidos.length} cheque(s) incluído(s)`);
	if (e.cheques_retirados && e.cheques_retirados.length) partes.push(`${e.cheques_retirados.length} cheque(s) retirado(s), de volta para a carteira`);
	if (e.lancamentos && e.lancamentos.length) partes.push(`${e.lancamentos.length} crédito(s) na conta, total de R$ ${moeda(e.valor_lancado)}`);
	if (e.cheques_criados && e.cheques_criados.length) partes.push(`${e.cheques_criados.length} cheque(s) de entrada cadastrado(s)`);
	if (e.pagamentos && Object.values(e.pagamentos).some((x) => x > 0)) partes.push(`pagamento(s) dos encargos ${Object.values(e.pagamentos).filter((x) => x > 0).join(', ')} (R$ ${moeda(e.encargos)})`);
	if (e.estornados && e.estornados.length) partes.push(`${e.estornados.length} lançamento(s) excluído(s) da conta, total de R$ ${moeda(e.valor_estornado)}`);
	if (e.debitos && e.debitos.length) partes.push(`${e.debitos.length} débito(s) de estorno de crédito antigo`);
	if (e.cheques_excluidos && e.cheques_excluidos.length) partes.push(`${e.cheques_excluidos.length} cheque(s) de entrada excluído(s)`);
	if (e.pagamentos_excluidos && e.pagamentos_excluidos.length) partes.push(`pagamento(s) ${e.pagamentos_excluidos.map((p) => p.codigo).join(', ')} dos encargos excluído(s)`);
	return partes.join('; ');
}

const corpoDe = (req) => {
	const c = req.body || {};
	return { ...c, conta: codigoDe(c.conta), fornecedor: codigoDe(c.fornecedor), cliente: codigoDe(c.cliente), filial: codigoDe(c.filial) };
};

module.exports.create = async function (req, res) {
	if (!await permitido(req, res, 'novo')) return;
	const efetuar = !!(req.body && req.body.efetuar);
	if (efetuar && !await permitido(req, res, 'efetuar')) return;
	try {
		const { depois, efeitos } = await descontos.novo(corpoDe(req), await acessoDe(req), { efetuar });
		const detalhe = resumoEfeitos(efeitos);
		await registrar(req, 'I', null, depois, `${rotulo(depois)} cadastrado${efetuar ? ' e efetuado' : ''}${detalhe ? `: ${detalhe}` : ''}`);
		await gravarLogs(req, efeitos);
		await registrarCheques(req, mudancasCheques(null, depois), `incluído no desconto ${depois.codigo}${efetuar ? ' (efetuado)' : ''}`);
		res.status(201).json({ ...comIds(depois), efeitos: { ...efeitos, logs: undefined }, message: `Desconto ${depois.codigo} gravado${efetuar ? ' e efetuado' : ' (aberto)'}: ${detalhe}.` });
	} catch (erro) {
		responderErro(res, erro, 'gravar o desconto');
	}
};

module.exports.update = async function (req, res) {
	if (!await permitido(req, res, 'alterar')) return;
	const efetuar = !!(req.body && req.body.efetuar);
	if (efetuar && !await permitido(req, res, 'efetuar')) return;
	try {
		const { antes, depois, efeitos } = await descontos.alterar(codigoDe(req.params.id), corpoDe(req), await acessoDe(req), { efetuar });
		const detalhe = resumoEfeitos(efeitos);
		await registrar(req, 'A', antes, depois, `${rotulo(depois)}${efetuar ? ' (efetuado)' : ''}${detalhe ? `: ${detalhe}` : ''}`);
		await gravarLogs(req, efeitos);
		await registrarCheques(req, mudancasCheques(antes, depois), `no desconto ${depois.codigo} alterado`);
		res.json({ ...comIds(depois), efeitos: { ...efeitos, logs: undefined }, message: `Desconto ${depois.codigo} alterado${efetuar ? ' e efetuado' : ''}${detalhe ? `: ${detalhe}` : ''}.` });
	} catch (erro) {
		responderErro(res, erro, 'alterar o desconto');
	}
};

function operacao(chave, rotina, verbo) {
	return async function (req, res) {
		if (!await permitido(req, res, chave)) return;
		try {
			const { antes, depois, efeitos } = await rotina(codigoDe(req.params.id), await acessoDe(req));
			const detalhe = resumoEfeitos(efeitos);
			await registrar(req, 'A', antes, depois, `${rotulo(depois)} ${verbo}${detalhe ? `: ${detalhe}` : ''}`);
			await gravarLogs(req, efeitos);
			await registrarCheques(req, mudancasCheques(antes, depois), `com o desconto ${depois.codigo} ${verbo}`);
			res.json({ ...comIds(depois), efeitos: { ...efeitos, logs: undefined }, message: `Desconto ${depois.codigo} ${verbo}${detalhe ? `: ${detalhe}` : ''}.` });
		} catch (erro) {
			responderErro(res, erro, `registrar: desconto ${verbo}`);
		}
	};
}

module.exports.efetuar = operacao('efetuar', descontos.efetuar, 'efetuado');
module.exports.estornar = operacao('estornar', descontos.estornar, 'estornado');

module.exports.delete = async function (req, res) {
	if (!await permitido(req, res, 'excluir')) return;
	try {
		const excluidos = await descontos.excluir(codigosDe(req.params.id), await acessoDe(req));
		for (const d of excluidos) {
			await registrar(req, 'E', d, null, `${rotulo(d)} (cheques de volta para a carteira)`);
			await registrarCheques(req, mudancasCheques(d, null), `de volta para a carteira (desconto ${d.codigo} excluído)`);
		}
		res.json({ message: `${excluidos.length} desconto(s) excluído(s); os cheques voltaram para a carteira.`, excluidos: excluidos.map((d) => d.codigo) });
	} catch (erro) {
		responderErro(res, erro, 'excluir os descontos');
	}
};

/** GET /desconto_cheque/filtros — campos, operadores, opções das listas e filtros prontos do filtro avançado. */
module.exports.filtros = function (req, res) {
	try {
		const c = descontos.catalogo;
		const campos = catalogoPublico(c.campos()).map((campo) => (campo.campo === 'situacao' ? { ...campo, opcoes: c.OPCOES_SITUACAO } : campo));
		res.json({ campos, atalhos: c.ATALHOS, situacoes: c.OPCOES_SITUACAO });
	} catch (erro) {
		responderErro(res, erro, 'carregar os filtros avançados');
	}
};
