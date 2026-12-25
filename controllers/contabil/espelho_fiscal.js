const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const espelho = require('../../services/contabil/espelho_fiscal');
const auditoriaEspelho = require('../../services/contabil/espelho_fiscal_auditoria');
const correcao = require('../../services/contabil/espelho_fiscal_correcao');
const filtrosEspelho = require('./espelho_fiscal_filtros');
const faturamentoDocumentos = require('../financeiro/faturamento_documentos');

/*
 * Contábil e Escrita > Escrita fiscal > Espelho fiscal: só a parte HTTP (permissão, leitura da requisição, resposta e
 * auditoria). As regras ficam em services/contabil/espelho_fiscal.js (decisões de 12/12/2026 em
 * docs/sped_fiscal/espelho_fiscal.md).
 *
 * Permissões (as do desktop + as novas da 382, script_espelho_fiscal.sql):
 *   381.01 Sincronizar notas (e incluir as pendentes)   381.02 Gerar a recuperação de ST na sincronização
 *   382.01 Abrir a tela (o front barra)                 382.02 Excluir o período
 *   382.03 Excluir nota                                 382.05 Atualizar do faturamento
 *   382.04 Recalcular (só para gravar; a comparação é consulta)
 *   033.35 Corrigir a nota (Alterar Tributos do Faturamento ESPELHO, como no desktop)
 * As consultas (GET) não são barradas aqui, como nas demais telas do contábil; o front barra a tela sem a 382.01.
 */

const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Contábil e Escrita &gt; Escrita Fiscal &gt; Sped Fiscal/Pis e Cofins';
const permissao = (codigo, item, funcao, acao) => ({ codigo, caminho: `${CAMINHO} &gt; ${item} &gt; Marcar ${funcao} (${codigo})`, acao });
const PERMISSAO = {
	sincronizar: permissao('381.01', '381 - Sincronizar Notas', 'Acessar', 'sincronizar as notas no espelho fiscal'),
	recuperacaoSt: permissao('381.02', '381 - Sincronizar Notas', 'Gerar Entradas c/ST', 'gerar a recuperação de ST'),
	excluirPeriodo: permissao('382.02', '382 - Auditar Notas', 'Excluir período', 'excluir o período do espelho fiscal'),
	excluirNota: permissao('382.03', '382 - Auditar Notas', 'Excluir nota', 'excluir notas do espelho fiscal'),
	recalcular: permissao('382.04', '382 - Auditar Notas', 'Recalcular', 'recalcular os impostos das notas do espelho fiscal'),
	atualizar: permissao('382.05', '382 - Auditar Notas', 'Atualizar do faturamento', 'atualizar o espelho fiscal pelo faturamento'),
	corrigir: {
		codigo: '033.35',
		caminho: 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Faturamento &gt; 033 - Gerenciador de faturamentos &gt; Marcar Alterar Tributos do Faturamento ESPELHO (033.35)',
		acao: 'corrigir notas do espelho fiscal',
	},
};
const STATUS_DO_ERRO = { invalido: 422, vazio: 422, nao_encontrado: 404, sped_gerado: 409, mes_fechado: 409 };

// Auditoria (xlog.log_alteracao): uma linha por nota, com os nomes da tela
const LOG = {
	tabela: 'cad_nf_espelho',
	entidade: 'Nota do espelho fiscal',
	rotulos: { numero: 'Número', filial: 'Empresa', data: 'Data de entrada/saída', total_nf: 'Total da nota', valor_icms: 'Valor do ICMS', origem: 'Origem' },
};

async function barrarSemPermissao(req, res, p) {
	if (await helper.verificarPermissao(p.codigo, req.userId)) return null;
	return res.status(403).json({
		message: `Você não tem permissão para ${p.acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${p.caminho}</small>`,
		permissao: p.codigo,
	});
}

function responderErro(res, erro, contexto) {
	if (erro instanceof espelho.ErroEspelho) {
		return res.status(STATUS_DO_ERRO[erro.tipo] || 422).json({ message: erro.message, tipo: erro.tipo, ...(erro.detalhes || {}) });
	}
	if (erro && erro.status === 401) return res.status(401).json({ message: erro.message });
	console.error(`Espelho fiscal: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Erro ao ${contexto}.` });
}

const paraLog = (nota, origem) => ({
	numero: nota.numero, filial: nota.filial, data: nota.data || nota.data_saida_entrada || '', total_nf: nota.total_nf, valor_icms: nota.valor_icms,
	...(origem ? { origem } : {}),
});
const linhaLog = (nota, acao, dados) => ({ ...LOG, registroId: nota.codigo, descricao: espelho.descrever(nota), acao, ...dados });
/** Uma linha de log por nota, gravadas em lote. */
const registrarNotas = (req, itens) => (itens.length ? auditoria.registrarLote(req, itens.map(([nota, acao, dados]) => linhaLog(nota, acao, dados))) : null);

/** GET /contabil_espelho_fiscal — listagem (texto, filial, mes | data_inicial/data_final, ent_sai, situacao, faturamento, avancado, colunas, ordem, offset, limit, somente_total). */
module.exports.index = async function (req, res) {
	try {
		res.json(await espelho.listar(req, req.query, { permitido: await filtrosEspelho.permitido(req) }));
	} catch (erro) {
		responderErro(res, erro, 'carregar as notas do espelho fiscal');
	}
};

/** GET /contabil_espelho_fiscal/filtros — catálogo do filtro avançado. */
module.exports.filtros = (req, res) => filtrosEspelho.catalogo(req, res);

/** GET /contabil_espelho_fiscal/opcoes — empresas liberadas e o mês anterior (o que o desktop abre). */
module.exports.opcoes = async function (req, res) {
	try {
		const hoje = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Sao_Paulo' }));
		const anterior = new Date(hoje.getFullYear(), hoje.getMonth() - 1, 1);
		res.json({
			empresas: await filtrosEspelho.empresas(req),
			mes: `${anterior.getFullYear()}-${String(anterior.getMonth() + 1).padStart(2, '0')}`,
			permissoes: Object.fromEntries(await Promise.all(Object.entries(PERMISSAO).map(async ([k, p]) => [k, !!(await helper.verificarPermissao(p.codigo, req.userId))]))),
		});
	} catch (erro) {
		responderErro(res, erro, 'carregar as opções da tela');
	}
};

/** GET /contabil_espelho_fiscal/situacao?filiais=&mes= — faixa do mês (no espelho, pendentes, diferenças, SPED gerado). */
module.exports.situacao = async function (req, res) {
	try {
		res.json(await espelho.situacao(req, req.query));
	} catch (erro) {
		responderErro(res, erro, 'carregar a situação do espelho');
	}
};

/** GET /contabil_espelho_fiscal/auditoria?filiais=&mes=&regras= — notas do espelho com problema (totais, situação, chave, CFOP, CST, sem itens). */
module.exports.auditoria = async function (req, res) {
	try {
		res.json(await auditoriaEspelho.auditar(req, req.query));
	} catch (erro) {
		responderErro(res, erro, 'auditar o espelho');
	}
};

/** GET /contabil_espelho_fiscal/pendentes?filiais=&mes= — notas do faturamento ainda fora do espelho. */
module.exports.pendentes = async function (req, res) {
	try {
		res.json(await espelho.pendentes(req, req.query));
	} catch (erro) {
		responderErro(res, erro, 'carregar as notas pendentes');
	}
};

/** GET /contabil_espelho_fiscal/diferencas?filiais=&mes= — notas do espelho diferentes do faturamento. */
module.exports.diferencas = async function (req, res) {
	try {
		res.json(await espelho.diferencas(req, req.query));
	} catch (erro) {
		responderErro(res, erro, 'carregar as diferenças com o faturamento');
	}
};

/** POST /contabil_espelho_fiscal/sincronizar — { filiais, mes, codigos? }. */
module.exports.sincronizar = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.sincronizar)) return;
		const recuperacaoSt = !!(await helper.verificarPermissao(PERMISSAO.recuperacaoSt.codigo, req.userId));
		const r = await espelho.sincronizar(req, req.body, { recuperacaoSt });
		for (let i = 0; i < r.codigos.length; i += 1000) {
			const notas = await espelho.listar(req, { ids: r.codigos.slice(i, i + 1000).join(','), limit: 0 }, { permitido: () => true });
			await registrarNotas(req, notas.data.map((nota) => [nota, 'I', { depois: paraLog(nota, 'Sincronização com o faturamento') }]));
		}
		const partes = [`${r.notas} nota(s)`];
		if (r.ctes) partes.push(`${r.ctes} CT-e`);
		let message = r.notas || r.ctes ? `Sincronização concluída: ${partes.join(' e ')} copiada(s) para o espelho.` : 'Não há notas a sincronizar no período: o espelho já está em dia.';
		if (r.recuperacao_st) message += ` ${r.recuperacao_st} item(ns) de compra com ST incluído(s) na recuperação de ST.`;
		if (!recuperacaoSt && !(req.body && req.body.codigos)) message += ' A recuperação de ST não foi gerada: falta a permissão 381.02.';
		res.json({ message, ...r });
	} catch (erro) {
		responderErro(res, erro, 'sincronizar o espelho fiscal');
	}
};

/** POST /contabil_espelho_fiscal/atualizar — { codigos, confirmar_sped }. */
module.exports.atualizar = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.atualizar)) return;
		const notas = await espelho.atualizar(req, req.body);
		await registrarNotas(req, notas.map((nota) => {
			const resumo = nota.diferencas.map((d) => `${d.rotulo}: ${d.espelho} → ${d.faturamento}`).join('; ');
			return [nota, nota.acao === 'removida' ? 'E' : 'A', {
				antes: paraLog(nota),
				depois: nota.acao === 'removida' ? null : { ...paraLog(nota), origem: `Atualizada do faturamento${resumo ? ` (${resumo})` : ''}` },
			}];
		}));
		const atualizadas = notas.filter((x) => x.acao === 'atualizada').length;
		const removidas = notas.length - atualizadas;
		const partes = [];
		if (atualizadas) partes.push(`${atualizadas} nota(s) atualizada(s) pelo faturamento`);
		if (removidas) partes.push(`${removidas} retirada(s) do espelho por não existirem mais no faturamento`);
		res.json({ message: `${partes.join(' e ')}.`, notas });
	} catch (erro) {
		responderErro(res, erro, 'atualizar o espelho fiscal');
	}
};

/** DELETE /contabil_espelho_fiscal/notas — { codigos, confirmar_sped }. */
module.exports.excluir = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.excluirNota)) return;
		const r = await espelho.excluir(req, req.body);
		await registrarNotas(req, r.notas.map((nota) => [nota, 'E', { antes: paraLog(nota) }]));
		res.json({ message: r.notas.length === 1 ? `Nota ${r.notas[0].numero} excluída do espelho.` : `${r.notas.length} notas excluídas do espelho.`, ...r });
	} catch (erro) {
		responderErro(res, erro, 'excluir as notas do espelho');
	}
};

/** DELETE /contabil_espelho_fiscal/periodo — { filiais, mes, confirmar_sped }. */
module.exports.excluirPeriodo = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.excluirPeriodo)) return;
		const r = await espelho.excluirPeriodo(req, req.body);
		await auditoria.registrar(req, {
			...LOG, registroId: 0, acao: 'E',
			descricao: `Período ${r.periodo.inicio.split('-').reverse().join('/')} a ${r.periodo.fim.split('-').reverse().join('/')} das empresas ${r.periodo.filiais.join(', ')} excluído do espelho (${r.excluidas} nota(s), ${r.ctes} CT-e)`,
			antes: { periodo: `${r.periodo.inicio} a ${r.periodo.fim}`, empresas: r.periodo.filiais.join(', '), notas: r.excluidas, ctes: r.ctes },
			rotulos: { periodo: 'Período', empresas: 'Empresas', notas: 'Notas', ctes: 'CT-e' },
		});
		res.json({ message: `Período excluído do espelho: ${r.excluidas} nota(s) e ${r.ctes} CT-e.`, ...r });
	} catch (erro) {
		responderErro(res, erro, 'excluir o período do espelho');
	}
};

/** GET /contabil_espelho_fiscal/:codigo — a nota do espelho, a comparação com o faturamento e os tributos dos itens. */
module.exports.read = async function (req, res) {
	try {
		const nota = await espelho.lerNota(req, req.params.codigo);
		const [tributos, { cab }] = await Promise.all([faturamentoDocumentos._interno.lerTributos(nota.codigo, true), correcao.lerCabecalho(req, nota.codigo)]);
		const editavel = correcao.editavel(cab);
		if (editavel.pode && editavel.cabecalho) editavel.transacoes = await correcao.transacoesEntrada(cab.FILIAL);
		res.json({ ...nota, tributos, editavel });
	} catch (erro) {
		responderErro(res, erro, 'carregar a nota do espelho');
	}
};

/** POST /contabil_espelho_fiscal/recalcular — { codigos, gravar, confirmar_sped }: atual × recalculado; gravando, exige a 382.04. */
module.exports.recalcular = async function (req, res) {
	try {
		const corpo = req.body || {};
		const gravar = corpo.gravar === true || corpo.gravar === 'S';
		if (gravar && await barrarSemPermissao(req, res, PERMISSAO.recalcular)) return;
		const r = await correcao.recalcular(req, corpo);
		const recalculadas = r.notas.filter((x) => x.situacao === 'recalculada');
		if (recalculadas.length) {
			// Campo a campo: totais da nota e cada valor alterado nos itens (como a correção grava)
			const texto = (v) => (typeof v === 'number' ? v.toFixed(2).replace('.', ',') : String(v ?? ''));
			const linhas = (x) => [
				...x.totais.map((t) => [t.campo.toLowerCase(), t.rotulo, t.atual, t.recalculado]),
				...x.itens.flatMap((i) => i.mudancas.map((m) => [`item_${i.item}_${m.campo.toLowerCase()}`, `Item ${i.item} · ${m.rotulo}`, m.atual, m.recalculado])),
			];
			await auditoria.registrarLote(req, recalculadas.map((x) => {
				const l = linhas(x);
				return {
					...LOG, registroId: x.codigo, acao: 'A', descricao: `${espelho.descrever(x)} recalculada pelas regras de tributação`,
					antes: Object.fromEntries(l.map(([k, , a]) => [k, texto(a)])),
					depois: Object.fromEntries(l.map(([k, , , d]) => [k, texto(d)])),
					rotulos: Object.fromEntries(l.map(([k, r]) => [k, r])),
				};
			}));
		}
		const conta = (sit) => r.notas.filter((x) => x.situacao === sit).length;
		const partes = gravar
			? [`${recalculadas.length} nota(s) recalculada(s)`, conta('igual') && `${conta('igual')} já estava(m) certa(s)`]
			: [`${conta('diferente')} nota(s) mudam com o recálculo`, conta('igual') && `${conta('igual')} ficam iguais`];
		if (conta('fora')) partes.push(`${conta('fora')} fora do recálculo`);
		if (conta('erro')) partes.push(`${conta('erro')} com erro no cálculo`);
		res.json({ message: `${partes.filter(Boolean).join(', ')}.`, ...r });
	} catch (erro) {
		responderErro(res, erro, 'recalcular as notas do espelho');
	}
};

/** PUT /contabil_espelho_fiscal/:codigo — { nota: { chave, transacao, data_saida_entrada }, itens: [{ item, ... }], confirmar_sped }. */
module.exports.corrigir = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.corrigir)) return;
		const r = await correcao.corrigir(req, req.params.codigo, req.body || {});
		if (!r.alterados) return res.json({ message: 'Nada foi alterado.', alterados: 0 });
		await auditoria.registrar(req, {
			tabela: LOG.tabela, entidade: LOG.entidade, registroId: r.nota.codigo, acao: 'A', descricao: `${espelho.descrever(r.nota)} corrigida`,
			antes: r.antes, depois: r.depois, rotulos: r.rotulos,
		});
		res.json({ message: `Nota ${r.nota.numero} corrigida no espelho.`, alterados: r.alterados, antes: r.antes, depois: r.depois, rotulos: r.rotulos });
	} catch (erro) {
		responderErro(res, erro, 'corrigir a nota do espelho');
	}
};

module.exports.PERMISSAO = PERMISSAO;
