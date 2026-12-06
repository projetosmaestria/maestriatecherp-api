const helper = require('../../utils/helper.util');
const filiais = require('../../utils/filiais_usuario');
const auditoria = require('../../utils/auditoria');
const colunasGrid = require('../../utils/colunas_grid');
const parametros = require('../../utils/parametros_cliente');
const { ErroFiltro, catalogoPublico } = require('../../utils/filtro_avancado');
const b = require('../../services/financeiro/baixa/banco');
const caixa = require('../../services/financeiro/caixa_balcao');
const cheques = require('../../services/financeiro/cheque_recebido');
const descontos = require('../../services/financeiro/desconto_cheque');

/*
 * Financeiro > Recebimentos > Cheques recebidos (TForm_Cheques do desktop): só a parte HTTP (permissão, leitura da
 * requisição, resposta e log). As regras ficam em services/financeiro/cheque_recebido.
 *
 *   GET    /cheque_recebido                     listagem + resumo por situação (103.01)
 *   GET    /cheque_recebido/filtros             catálogo do filtro avançado
 *   GET    /cheque_recebido/novo                o que o cadastro precisa: caixa aberto, padrões e parâmetros (103.01)
 *   GET    /cheque_recebido/contas              contas de origem liberadas; caixa=N sem os caixas (103.01)
 *   GET    /cheque_recebido/relatorio           linhas do relatório (?detalhado=1 com origem e destino) (103.05)
 *   GET    /cheque_recebido/:id                 cheque com o que pode ser feito (103.01)
 *   GET    /cheque_recebido/:id/origem_destino  títulos recebidos, pagamentos, depósito e desconto (103.07)
 *   POST   /cheque_recebido                     novo (103.02)
 *   PUT    /cheque_recebido/:id                 alterar (103.03)
 *   DELETE /cheque_recebido/:ids                excluir, tudo ou nada (103.04)
 *   POST   /cheque_recebido/:id/devolver        devolução / substituição (103.06)
 *   POST   /cheque_recebido/:id/desfazer        desfazer a substituição (103.06)
 *   POST   /cheque_recebido/:id/trocar          trocar o cheque do caixa por dinheiro (103.06)
 *   GET    /cheque_recebido/:id/cancelar_desconto     valores iniciais do cancelamento do desconto (103.08)
 *   POST   /cheque_recebido/:id/cancelar_desconto     cancelar o desconto e registrar a devolução (103.08)
 *   POST   /cheque_recebido/:id/estornar_cancelamento estornar o cancelamento do desconto (103.08)
 *   POST   /cheque_recebido/exportar_rgbsys     arquivo TXT no layout RGBsys; conferir=1 só confere (103.09)
 */

const PERMISSOES = {
	consultar: ['103.01', 'Consultar', 'consultar os cheques recebidos'],
	novo: ['103.02', 'Novo', 'cadastrar cheques recebidos'],
	alterar: ['103.03', 'Alterar', 'alterar cheques recebidos'],
	excluir: ['103.04', 'Excluir', 'excluir cheques recebidos'],
	relatorios: ['103.05', 'Relatórios', 'emitir relatórios e exportar os cheques recebidos'],
	situacao: ['103.06', 'Alterar situação', 'devolver, substituir ou trocar cheques recebidos'],
	detalhes: ['103.07', 'Detalhes', 'consultar a origem e o destino dos cheques recebidos'],
	desconto: ['103.08', 'Cancelar desconto', 'cancelar o desconto de cheques recebidos e estornar o cancelamento'],
	rgbsys: ['103.09', 'Exportação - Layout RGBsys', 'exportar os cheques recebidos para o RGBsys'],
};
const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Recebimentos &gt; 103 - Cheques recebidos';

const LOG = {
	tabela: 'cheques', entidade: 'Cheque recebido',
	rotulos: {
		cliente: 'Cliente', banco: 'Banco', agencia: 'Agência', conta: 'Conta', num_cheque: 'Número do cheque', valor: 'Valor', vencimento: 'Vencimento',
		emitente: 'Emitente', historico: 'Histórico', situacao: 'Situação', alinea: 'Alínea', devolucao: 'Última devolução', origem: 'Conta/caixa de origem',
		empresa: 'Empresa', conta_deposito: 'Conta do depósito', baixa: 'Data da baixa', receb_subst: 'Recebimento substituto', pgto_subst: 'Pagamento substituto',
		troca: 'Troca no caixa',
	},
};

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
	console.error(`Cheques recebidos: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Não foi possível ${contexto}.` });
}

const codigoDe = (v) => Number(helper.verificarDecodificarPk(v)) || 0;
const codigosDe = (v) => String(v || '').split(',').map(codigoDe).filter((n) => n > 0);
// Filtros da listagem/relatório/exportação: o cliente vem da busca de clientes (código codificado com COD_HASHED)
const consultaDe = (q) => ({ ...q, cliente: q.cliente !== undefined && q.cliente !== '' ? codigoDe(q.cliente) : q.cliente });
const moeda = (v) => b.moeda(v);
const dataBr = (iso) => (iso ? String(iso).split('-').reverse().join('/') : '');

/** Cheque como aparece no log (antes/depois). */
const paraLog = (c) => c && ({
	cliente: c.cliente ? `${c.cliente} - ${c.cliente_nome}` : c.cliente_nome, banco: c.banco, agencia: c.agencia, conta: c.conta, num_cheque: c.numero,
	valor: c.valor, vencimento: dataBr(c.vencimento), emitente: c.emitente, historico: c.historico, situacao: c.situacao_texto, alinea: c.alinea_texto,
	devolucao: dataBr(c.devolucao), origem: c.conta_origem_nome || '', empresa: c.empresa || '', conta_deposito: c.conta_deposito ? `${c.conta_deposito} - ${c.conta_deposito_nome}` : '',
	baixa: dataBr(c.baixa), receb_subst: c.receb_subst || '', pgto_subst: c.pgto_subst || '', troca: c.cod_troca || '',
});
const rotulo = (c) => `cheque nº ${c.numero} (${c.banco} / ${c.agencia} / ${c.conta}) de ${c.cliente_nome || c.emitente} - R$ ${moeda(c.valor)}`;
const registrar = (req, acao, antes, depois, descricao) => auditoria.registrar(req, {
	...LOG, registroId: (depois || antes).codigo, acao, antes: paraLog(antes), depois: paraLog(depois), descricao,
});

module.exports.index = async function (req, res) {
	if (!await permitido(req, res, 'consultar')) return;
	try {
		const catalogo = cheques.catalogo.colunas();
		const pedidas = req.query.colunas ? colunasGrid.colunasValidas(catalogo, req.query.colunas) : colunasGrid.colunasPadrao(catalogo);
		const extras = pedidas.filter((c) => catalogo[c].sql);
		res.json(await cheques.listar(consultaDe(req.query), await acessoDe(req), { extras }));
	} catch (erro) {
		responderErro(res, erro, 'carregar os cheques recebidos');
	}
};

module.exports.relatorio = async function (req, res) {
	if (!await permitido(req, res, 'relatorios')) return;
	try {
		res.json(await cheques.relatorio(consultaDe(req.query), await acessoDe(req), { detalhado: req.query.detalhado === '1' }));
	} catch (erro) {
		responderErro(res, erro, 'montar o relatório de cheques recebidos');
	}
};

/**
 * Exportação no layout RGBsys: { codigos } (os selecionados, até 500) ou { filtros } (os parâmetros da grid, até 500).
 * Com conferir=1 só confere e devolve { nome, quantidade, valor, ja_exportados } (exportações anteriores pelo SAX Web,
 * para a tela pedir confirmação); sem ele devolve o arquivo (Windows-1252, CRLF) e grava a auditoria em cada cheque.
 */
module.exports.exportarRgbsys = async function (req, res) {
	if (!await permitido(req, res, 'rgbsys')) return;
	try {
		const corpo = req.body || {};
		// Seleção informada que não traz nenhum código válido: 422 (nunca cai nos filtrados)
		const pedidos = (Array.isArray(corpo.codigos) ? corpo.codigos : String(corpo.codigos ?? '').split(',')).map((v) => String(v ?? '').trim()).filter(Boolean);
		const codigos = codigosDe(pedidos.join(','));
		if (pedidos.length && !codigos.length) return res.status(422).json({ message: 'Nenhum cheque válido selecionado.', erros: ['Nenhum cheque válido selecionado.'] });
		const temFiltros = corpo.filtros && typeof corpo.filtros === 'object' && !Array.isArray(corpo.filtros);
		if (!codigos.length && !temFiltros) {
			return res.status(422).json({ message: 'Selecione os cheques ou informe os filtros da exportação.', erros: ['Selecione os cheques ou informe os filtros da exportação.'] });
		}
		const filtros = !codigos.length ? consultaDe(corpo.filtros) : null;
		const conferir = corpo.conferir === true || String(corpo.conferir) === '1';
		const r = await cheques.rgbsys.preparar({ codigos, filtros }, await acessoDe(req), { gerar: !conferir });
		if (conferir) {
			return res.json({ nome: r.nome, quantidade: r.quantidade, valor: r.valor, ja_exportados: r.ja_exportados });
		}
		// Auditoria de cada cheque, com o usuário lido uma vez e as linhas gravadas em lote
		await auditoria.registrarLote(req, r.cheques.map((c) => ({
			tabela: LOG.tabela, entidade: LOG.entidade, registroId: c.codigo, acao: 'A',
			antes: { [cheques.rgbsys.CAMPO_LOG]: '' }, depois: { [cheques.rgbsys.CAMPO_LOG]: r.nome },
			rotulos: { [cheques.rgbsys.CAMPO_LOG]: cheques.rgbsys.ROTULO_LOG }, descricao: rotulo(c),
		})));
		res.set({
			'Content-Type': 'text/plain; charset=windows-1252',
			'Content-Disposition': `attachment; filename="${r.nome}"`,
			'X-Quantidade-Cheques': String(r.quantidade),
		});
		return res.send(r.conteudo);
	} catch (erro) {
		return responderErro(res, erro, 'exportar os cheques para o RGBsys');
	}
};

/** O que o cadastro precisa: caixa aberto do usuário (o cheque entra "Em caixa"), cliente e conta padrão, parâmetros. */
module.exports.novo = async function (req, res) {
	if (!await permitido(req, res, 'consultar')) return;
	try {
		const acesso = await acessoDe(req);
		const [sessao, empresa, empresaNoCheque] = await Promise.all([
			caixa.abertaDoUsuario(null, acesso.usuario), parametros.empresaDoLogin().catch(() => null), cheques.empresaNoCheque(null),
		]);
		const clientePadrao = empresa && Number(empresa.CLIENTE_PADRAO) > 0
			? (await b.consultar(`SELECT CODIGO AS codigo, TRIM(NOME) AS nome FROM ${b.PUB()}.cad_clie WHERE CODIGO = :c`, { c: Number(empresa.CLIENTE_PADRAO) }))[0] || null
			: null;
		// Conta de origem padrão: a conta padrão do colaborador (conta_vendedor) ou a conta caixa da empresa do login
		const [padraoUsuario] = await b.consultar(`SELECT CONTA AS conta FROM ${b.FIN()}.conta_vendedor WHERE VENDEDOR = :u AND PADRAO = 'S' LIMIT 1`, { u: acesso.usuario }).catch(() => []);
		const codigoConta = Number(padraoUsuario && padraoUsuario.conta) || Number(empresa && empresa.CONTA_CAIXA) || 0;
		const contaPadrao = codigoConta ? await cheques.contas({ texto: String(codigoConta), caixa: true, limite: 5 }, acesso).then((r) => r.data.find((c) => c.codigo === codigoConta) || null) : null;
		const empresas = empresaNoCheque
			? await b.consultar(`SELECT FILIAL AS filial, COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), TRIM(NOME_REDUZ)) AS nome FROM ${b.PRI()}.empresas
				WHERE IFNULL(ATIVO, 'S') = 'S' ${acesso.filiais ? (acesso.filiais.length ? `AND FILIAL IN (${acesso.filiais.map(Number).join(',')})` : 'AND 1 = 0') : ''} ORDER BY FILIAL`)
			: [];
		res.json({
			caixa: sessao ? { id: sessao.id, caixa: sessao.caixa, caixa_nome: sessao.caixa_nome } : null,
			cliente_padrao: clientePadrao, conta_padrao: contaPadrao, empresa_no_cheque: empresaNoCheque, empresas,
			filial_login: empresa ? Number(empresa.filial) || 0 : 0,
		});
	} catch (erro) {
		responderErro(res, erro, 'preparar o cadastro do cheque');
	}
};

module.exports.contas = async function (req, res) {
	if (!await permitido(req, res, 'consultar')) return;
	try {
		res.json(await cheques.contas({
			texto: req.query.texto, caixa: req.query.caixa !== 'N', limite: parseInt(req.query.limit, 10) || 50, deslocamento: parseInt(req.query.offset, 10) || 0,
		}, await acessoDe(req)));
	} catch (erro) {
		responderErro(res, erro, 'carregar as contas');
	}
};

module.exports.read = async function (req, res) {
	if (!await permitido(req, res, 'consultar')) return;
	try {
		const c = await cheques.ler(codigoDe(req.params.id), await acessoDe(req));
		if (!c) return res.status(404).json({ message: 'Cheque recebido não encontrado.' });
		res.json({ ...c, historico_id: helper.verificarCodificarPk(c.codigo) });
	} catch (erro) {
		responderErro(res, erro, 'carregar o cheque recebido');
	}
};

module.exports.origemDestino = async function (req, res) {
	if (!await permitido(req, res, 'detalhes')) return;
	try {
		const c = await cheques.ler(codigoDe(req.params.id), await acessoDe(req));
		if (!c) return res.status(404).json({ message: 'Cheque recebido não encontrado.' });
		res.json({
			cheque: { codigo: c.codigo, numero: c.numero, valor: c.valor, cliente_nome: c.cliente_nome, situacao: c.situacao, situacao_texto: c.situacao_texto },
			...(await cheques.origemDestino(c)),
		});
	} catch (erro) {
		responderErro(res, erro, 'carregar a origem e o destino do cheque');
	}
};

module.exports.create = async function (req, res) {
	if (!await permitido(req, res, 'novo')) return;
	try {
		const corpo = req.body || {};
		const { depois, caixa: sessao } = await cheques.novo({ ...corpo, cliente: codigoDe(corpo.cliente), conta_origem: codigoDe(corpo.conta_origem) }, await acessoDe(req));
		await registrar(req, 'I', null, depois, `${rotulo(depois)} cadastrado${sessao ? ` no caixa (sessão ${sessao})` : ''}`);
		res.status(201).json({ ...depois, message: `Cheque nº ${depois.numero} gravado${sessao ? ' no seu caixa aberto' : ' em carteira'}.` });
	} catch (erro) {
		responderErro(res, erro, 'gravar o cheque');
	}
};

module.exports.update = async function (req, res) {
	if (!await permitido(req, res, 'alterar')) return;
	try {
		const corpo = req.body || {};
		const dados = { ...corpo };
		if (corpo.cliente !== undefined) dados.cliente = codigoDe(corpo.cliente);
		if (corpo.conta_origem !== undefined) dados.conta_origem = codigoDe(corpo.conta_origem);
		const { antes, depois } = await cheques.alterar(codigoDe(req.params.id), dados, await acessoDe(req));
		await registrar(req, 'A', antes, depois, rotulo(depois));
		res.json({ ...depois, message: 'Cheque alterado.' });
	} catch (erro) {
		responderErro(res, erro, 'alterar o cheque');
	}
};

module.exports.delete = async function (req, res) {
	if (!await permitido(req, res, 'excluir')) return;
	try {
		const excluidos = await cheques.excluir(codigosDe(req.params.id), await acessoDe(req));
		for (const c of excluidos) await registrar(req, 'E', c, null, `${rotulo(c)}${c.situacao === 'X' ? ' (retirado do saldo de cheques do caixa)' : ''}${c.cod_troca ? ' (troca desfeita)' : ''}`);
		res.json({ message: `${excluidos.length} cheque(s) excluído(s).`, excluidos: excluidos.map((c) => c.codigo) });
	} catch (erro) {
		responderErro(res, erro, 'excluir os cheques');
	}
};

/** Texto do que a ocorrência lançou (log e mensagem da tela). */
function resumoEfeitos(e) {
	const partes = [];
	if (e.estorno) partes.push(`débito de estorno de R$ ${moeda(e.estorno.valor)} na conta do depósito (lançamento ${e.estorno.lancamento})`);
	if (e.excluido) partes.push(`lançamento ${e.excluido.id} do depósito excluído da conta`);
	if (e.deposito) partes.push(`retirado do depósito ${e.deposito}`);
	if (e.recebimento) partes.push(`recebimento substituto ${e.recebimento.codigo} de R$ ${moeda(e.recebimento.valor)} para ${e.recebimento.cliente} - ${e.recebimento.cliente_nome}`);
	if (e.pagamento) partes.push(`pagamento substituto ${e.pagamento.codigo} de R$ ${moeda(e.pagamento.valor)} para ${e.pagamento.fornecedor} - ${e.pagamento.fornecedor_nome}`);
	if (e.recebimento_excluido) partes.push(`recebimento substituto ${e.recebimento_excluido.codigo} excluído`);
	if (e.pagamento_excluido) partes.push(`pagamento substituto ${e.pagamento_excluido.codigo} excluído`);
	if (e.debito) partes.push(`débito de R$ ${moeda(e.debito.valor)} na conta ${e.debito.conta} (lançamento ${e.debito.lancamento})`);
	if (e.juros) partes.push(`pagamento ${e.juros.pagamento} dos juros de R$ ${moeda(e.juros.valor)}`);
	if (e.credito) partes.push(`crédito de R$ ${moeda(e.credito.valor)} na conta ${e.credito.conta} (lançamento ${e.credito.lancamento})`);
	if (e.juros_excluido) partes.push(`pagamento ${e.juros_excluido} dos juros do cancelamento excluído`);
	if (e.troca) partes.push(`saída de R$ ${moeda(e.troca.valor)} em dinheiro do caixa (sessão ${e.troca.sessao})`);
	return partes.join('; ');
}

const LOG_DESCONTO = { tabela: 'desc_cheques', entidade: 'Desconto de cheques', rotulos: { cheque_cancelado: 'Cheque com o desconto cancelado' } };
async function registrarNoDesconto(req, d, antes, depois, detalhe) {
	const cancelado = (c) => (c && c.situacao !== 'T' ? `nº ${c.numero}${c.alinea ? ` (alínea ${c.alinea})` : ''}` : '');
	await auditoria.registrar(req, {
		...LOG_DESCONTO, registroId: d.codigo, acao: 'A', antes: { cheque_cancelado: cancelado(antes) }, depois: { cheque_cancelado: cancelado(depois) },
		descricao: `cheque nº ${depois.numero} ${depois.situacao === 'T' ? 'com o cancelamento do desconto estornado' : 'com o desconto cancelado'}${detalhe ? `: ${detalhe}` : ''}`.slice(0, 200),
	});
}

function ocorrencia(chave, rotina, verbo) {
	return async function (req, res) {
		if (!await permitido(req, res, chave)) return;
		try {
			const corpo = req.body || {};
			const dados = { ...corpo };
			// Empresa (busca em /empresa, que codifica o código), cliente e fornecedor chegam codificados com COD_HASHED
			if (corpo.recebimento) dados.recebimento = { ...corpo.recebimento, cliente: codigoDe(corpo.recebimento.cliente), filial: codigoDe(corpo.recebimento.filial) };
			if (corpo.pagamento) dados.pagamento = { ...corpo.pagamento, fornecedor: codigoDe(corpo.pagamento.fornecedor), filial: codigoDe(corpo.pagamento.filial) };
			const { antes, depois, efeitos, desconto } = await rotina(codigoDe(req.params.id), dados, await acessoDe(req));
			const detalhe = resumoEfeitos(efeitos);
			await registrar(req, 'A', antes, depois, `${rotulo(depois)} ${verbo}${detalhe ? `: ${detalhe}` : ''}`);
			for (const [acao, texto] of efeitos.logs || []) await auditoria.logDesktop(req, acao, texto);
			// Cancelamento e estorno do cancelamento também no histórico do desconto de cheques
			if (desconto) await registrarNoDesconto(req, desconto, antes, depois, detalhe);
			res.json({ ...depois, efeitos: { ...efeitos, logs: undefined }, message: `Cheque nº ${depois.numero} ${verbo}${detalhe ? `: ${detalhe}` : ''}.` });
		} catch (erro) {
			responderErro(res, erro, `registrar: cheque ${verbo}`);
		}
	};
}

module.exports.devolver = ocorrencia('situacao', cheques.devolver, 'devolvido');
module.exports.desfazer = ocorrencia('situacao', cheques.desfazer, 'com a substituição desfeita');
module.exports.trocar = ocorrencia('situacao', cheques.trocar, 'trocado no caixa');
// O fornecedor dos juros só vale quando o desconto não tem (chega codificado da busca de fornecedores)
const comFornecedor = (rotina) => (codigo, dados, acesso) => rotina(codigo, { ...dados, fornecedor: codigoDe(dados.fornecedor) }, acesso);
module.exports.cancelarDesconto = ocorrencia('desconto', comFornecedor(descontos.cancelar), 'com o desconto cancelado (devolvido)');
module.exports.estornarCancelamento = ocorrencia('desconto', descontos.estornarCancelamento, 'com o cancelamento do desconto estornado');

/** GET /cheque_recebido/:id/cancelar_desconto — desconto do cheque, valores iniciais da janela e alíneas. */
module.exports.previaCancelamento = async function (req, res) {
	if (!await permitido(req, res, 'desconto')) return;
	try {
		res.json(await descontos.previaCancelamento(codigoDe(req.params.id), await acessoDe(req)));
	} catch (erro) {
		responderErro(res, erro, 'preparar o cancelamento do desconto');
	}
};

/** GET /cheque_recebido/filtros — campos, operadores, opções das listas e filtros prontos do filtro avançado. */
module.exports.filtros = function (req, res) {
	try {
		const c = cheques.catalogo;
		const opcoes = { situacao: c.OPCOES_SITUACAO, alinea: c.OPCOES_ALINEA, origem: c.OPCOES_ORIGEM };
		const campos = catalogoPublico(c.campos()).map((campo) => (opcoes[campo.campo] ? { ...campo, opcoes: opcoes[campo.campo] } : campo));
		res.json({
			campos, atalhos: c.ATALHOS, situacoes: c.OPCOES_SITUACAO, alineas: cheques.regras.ALINEAS, alinea_troca: cheques.regras.ALINEA_TROCA,
			alineas_substituto_obrigatorio: cheques.regras.ALINEAS_SUBSTITUTO_OBRIGATORIO,
		});
	} catch (erro) {
		responderErro(res, erro, 'carregar os filtros avançados');
	}
};

/*
 * GET /cheque_receber — compatibilidade dos dashboards do Financeiro (cheques a receber no período): situacao "A"
 * (a compensar: em carteira e em caixa), filial, projeto (do título recebido com o cheque), data_inicial/final no
 * vencimento. Mesma forma de resposta de antes (num_cheque, conta_detalhes, fornecedor), sem paginação.
 */
module.exports.dashboard = async function (req, res) {
	// Sem conferir a 103.01, como antes: o dashboard do Financeiro mostra o total sem abrir a tela de cheques
	try {
		const q = req.query;
		const acesso = await acessoDe(req);
		const filial = Number(q.filial) || 0;
		const projeto = Number(q.projeto) || 0;
		const consulta = {
			situacoes: !q.situacao || q.situacao === 'A' ? 'C,X' : q.situacao, vencimento_inicial: q.data_inicial, vencimento_final: q.data_final,
			limit: '0', sem_resumo: '1', ordem: JSON.stringify([{ campo: 'vencimento', ordem: 'asc' }]),
		};
		let { data } = await cheques.listar(consulta, acesso);
		if (filial || projeto) {
			const F = require('../../utils/banco_empresa').banco('financeiro');
			const lista = data.map((c) => c.codigo);
			const ligados = lista.length ? await b.consultar(`SELECT DISTINCT CC.CHEQ_EMIT_RECEB AS cheque, R.FILIAL AS filial, R.ID_PROJETO AS projeto
				FROM ${F}.contas_cheques CC JOIN ${F}.ct_receb R ON R.CODIGO = CC.CT_PAGAR_RECEB
				WHERE CC.EMIT_RECEB = 'R' AND CC.PAGAR_RECEB = 'R' AND CC.CHEQ_EMIT_RECEB IN (:lista)`, { lista }) : [];
			const porCheque = new Map();
			for (const l of ligados) { if (!porCheque.has(Number(l.cheque))) porCheque.set(Number(l.cheque), []); porCheque.get(Number(l.cheque)).push(l); }
			data = data.filter((c) => {
				const titulos = porCheque.get(c.codigo) || [];
				if (projeto && !titulos.some((x) => Number(x.projeto) === projeto)) return false;
				if (filial && titulos.length && !titulos.some((x) => Number(x.filial) === filial)) return false;
				if (filial && !titulos.length && c.filial && c.filial !== filial) return false;
				return true;
			});
		}
		res.json({
			total: data.length,
			data: data.map((c) => ({
				codigo: c.codigo, num_cheque: c.numero, valor: c.valor, vencimento: c.vencimento, situacao: c.situacao, banco: c.banco, agencia: c.agencia, conta: c.conta,
				emitente: c.emitente, cliente: { codigo: c.cliente, nome: c.cliente_nome },
				conta_detalhes: { agencia: c.agencia, nome: c.emitente }, fornecedor: { razao_social: c.cliente_nome },
			})),
		});
	} catch (erro) {
		responderErro(res, erro, 'carregar os cheques a receber');
	}
};
