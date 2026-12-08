const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const planos = require('../../services/contabil/plano_contabil');
const filtrosPlano = require('./plano_contabil_filtros');

/*
 * Contábil e Escrita > Plano contábil: só a parte HTTP (permissão, leitura da requisição, resposta e auditoria). As
 * regras ficam em services/contabil/plano_contabil.js.
 *
 * Permissões como no desktop corrigido (commit 5f8a1eee2 do newsax): a 064 (Plano de contas, a mesma do plano
 * financeiro, que o menu Contábil do desktop confere) — .01 abre a tela, .02 inclui, .03 altera e faz as ações de
 * manutenção (atualizar titular, sincronizar com o plano financeiro e ajustar a estrutura), .04 relatórios
 * (exportação, no front) e .06 exclui; a geração do plano idêntico usa a 174.01. A consulta (GET) não é barrada: a
 * lista também serve de busca de contas contábeis em outras telas; o front barra a tela sem a .01.
 */

const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso';
const CAMINHO_064 = `${CAMINHO} &gt; Aba Financeiro &gt; Cadastros &gt; 064 - Plano financeiro`;
const PERMISSAO = {
	novo: { codigo: '064.02', caminho: `${CAMINHO_064} &gt; Marcar Novo (064.02)`, acao: 'cadastrar contas no plano contábil' },
	alterar: { codigo: '064.03', caminho: `${CAMINHO_064} &gt; Marcar Alterar (064.03)`, acao: 'alterar o plano contábil' },
	excluir: { codigo: '064.06', caminho: `${CAMINHO_064} &gt; Marcar Excluir (064.06)`, acao: 'excluir contas do plano contábil' },
	gerar: {
		codigo: '174.01', caminho: `${CAMINHO} &gt; Aba Financeiro &gt; Supervisor &gt; 174 - Gerar fornecedores no plano contábil (é o item do plano contábil idêntico; o nome está trocado na árvore do desktop) &gt; Marcar Acessar (174.01)`,
		acao: 'gerar o plano contábil idêntico ao plano financeiro',
	},
};
const STATUS_DO_ERRO = { invalido: 422, nao_encontrado: 404, em_uso: 409, identico: 409, conflito: 409 };

// Auditoria (xlog.log_alteracao): nomes dos campos como aparecem na tela
const LOG = {
	tabela: 'plano_contabil',
	entidade: 'Plano contábil',
	rotulos: {
		cod_contabil: 'Código contábil', nome: 'Nome', tipo_conta: 'Tipo de conta', ana_sin: 'Sintética/analítica', deb_cre: 'Natureza',
		ativa: 'Situação', cod_relacional: 'Código relacional', relatorios: 'Sai nos relatórios', titular: 'Conta superior',
	},
};
const paraLog = (r) => ({
	cod_contabil: r.cod_contabil, nome: r.nome, tipo_conta: r.tipo_conta_nome, ana_sin: r.ana_sin_nome, deb_cre: r.deb_cre_nome,
	ativa: r.situacao_nome, cod_relacional: r.cod_relacional, relatorios: r.relatorios_texto,
	titular: r.superior ? `${r.superior.cod_contabil} - ${r.superior.nome}` : '',
});
// Conta superior que mudou de sintética/analítica junto com a inclusão, a alteração ou a exclusão de uma subconta
const logSuperior = (s, motivo) => ({
	...LOG, registroId: s.codigo, acao: 'A', rotulos: { ana_sin: 'Sintética/analítica' },
	antes: { ana_sin: s.de === 'S' ? 'Sintética' : 'Analítica' }, depois: { ana_sin: s.para === 'S' ? 'Sintética' : 'Analítica' },
	descricao: `${s.cod_contabil} - ${s.nome} (${motivo})`,
});

/** 403 com o caminho da permissão; null quando o usuário pode fazer a ação. */
async function barrarSemPermissao(req, res, permissao) {
	if (await helper.verificarPermissao(permissao.codigo, req.userId)) return null;
	return res.status(403).json({
		message: `Você não tem permissão para ${permissao.acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${permissao.caminho}</small>`,
		permissao: permissao.codigo,
	});
}

function responderErro(res, erro, contexto) {
	if (erro instanceof planos.ErroPlano) {
		return res.status(STATUS_DO_ERRO[erro.tipo] || 422).json({ message: erro.message, ...erro.detalhes });
	}
	console.error(`Plano contábil: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Erro ao ${contexto}.` });
}

const simulando = (req) => String(req.query.simular || '') === '1';

/** GET /plano_contabil — listagem (texto, tipo_conta, deb_cre, ativa, ana_sin, ids, avancado, somente_total, colunas, ordem, offset, limit). */
module.exports.index = async function (req, res) {
	try {
		res.json(await planos.listar(req, req.query, { permitido: await filtrosPlano.permitido(req) }));
	} catch (erro) {
		responderErro(res, erro, 'carregar o plano contábil');
	}
};

/** GET /plano_contabil/filtros — catálogo do filtro avançado da listagem. */
module.exports.filtros = (req, res) => filtrosPlano.catalogo(req, res);

/** GET /plano_contabil/opcoes — plano idêntico, máscara e listas do cadastro. */
module.exports.opcoes = async function (req, res) {
	try {
		res.json(await planos.opcoes());
	} catch (erro) {
		responderErro(res, erro, 'carregar as opções da tela');
	}
};

module.exports.read = async function (req, res) {
	try {
		res.json(await planos.ler(req, planos.codigoReal(req.params.id)));
	} catch (erro) {
		responderErro(res, erro, 'carregar a conta contábil');
	}
};

/** GET /plano_contabil/:id/resumo — prévia da listagem. */
module.exports.resumo = async function (req, res) {
	try {
		res.json(await planos.resumo(req, planos.codigoReal(req.params.id)));
	} catch (erro) {
		responderErro(res, erro, 'carregar o resumo da conta contábil');
	}
};

module.exports.create = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.novo)) return;
		const { registro, superiores } = await planos.incluir(req, req.body);
		await auditoria.registrar(req, { ...LOG, registroId: registro.reduzido, acao: 'I', depois: paraLog(registro), descricao: planos.descrever(registro) });
		if (superiores.length) await auditoria.registrarLote(req, superiores.map((s) => logSuperior(s, `recebeu a subconta ${registro.cod_contabil}`)));
		res.status(201).json(registro);
	} catch (erro) {
		responderErro(res, erro, 'cadastrar a conta contábil');
	}
};

module.exports.update = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.alterar)) return;
		const { antes, depois, superiores } = await planos.alterar(req, req.params.id, req.body);
		await auditoria.registrar(req, { ...LOG, registroId: depois.reduzido, acao: 'A', antes: paraLog(antes), depois: paraLog(depois), descricao: planos.descrever(depois) });
		if (superiores.length) await auditoria.registrarLote(req, superiores.map((s) => logSuperior(s, `troca do código ${antes.cod_contabil} → ${depois.cod_contabil}`)));
		res.json(depois);
	} catch (erro) {
		responderErro(res, erro, 'alterar a conta contábil');
	}
};

/** DELETE /plano_contabil/:id — uma ou várias contas separadas por vírgula, tudo ou nada (409 com as que estão em uso). */
module.exports.delete = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.excluir)) return;
		const { excluidas, superiores } = await planos.excluir(req, req.params.id);
		await auditoria.registrarLote(req, [
			...excluidas.map((r) => ({ ...LOG, registroId: r.reduzido, acao: 'E', antes: paraLog(r), descricao: planos.descrever(r) })),
			...superiores.map((s) => logSuperior(s, 'ficou sem subcontas')),
		]);
		res.json({ message: excluidas.length === 1 ? `Conta ${planos.descrever(excluidas[0])} excluída.` : `${excluidas.length} contas excluídas.` });
	} catch (erro) {
		responderErro(res, erro, 'excluir a(s) conta(s) contábil(eis)');
	}
};

/** POST /plano_contabil/atualizar_titular — titular, nível e sintética pelo código de todas as contas (?simular=1 não grava). */
module.exports.atualizarTitular = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.alterar)) return;
		const r = await planos.atualizarTitular(req, { simular: simulando(req) });
		if (!r.simulacao && r.mudancas.length) {
			await auditoria.registrarLote(req, r.mudancas.map((m) => ({
				...LOG, registroId: m.codigo, acao: 'A', rotulos: { titular: 'Conta titular', nivel: 'Nível gravado', ana_sin: 'Sintética/analítica' },
				antes: m.log.antes, depois: m.log.depois, descricao: `${m.cod_contabil} - ${m.nome} (Atualizar titular das contas)`,
			})));
		}
		const { mudancas, ...resposta } = r;
		res.json({ ...resposta, message: r.simulacao ? undefined : `Titular atualizado: ${r.alteradas.toLocaleString('pt-BR')} de ${r.total.toLocaleString('pt-BR')} conta(s) alterada(s).` });
	} catch (erro) {
		responderErro(res, erro, 'atualizar o titular das contas');
	}
};

/** POST /plano_contabil/sincronizar — copia o plano financeiro para o plano contábil sem apagar nada (?simular=1 não grava). */
module.exports.sincronizar = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.alterar)) return;
		const { simulacao, plano } = await planos.sincronizar(req, { simular: simulando(req) });
		if (!simulacao) await auditoria.registrarLote(req, planos.logsDaCopia(plano, 'Sincronizar com o plano financeiro').map((l) => ({ ...LOG, ...l })));
		const r = planos.resumoDaCopia(plano);
		res.json({
			simulacao, ...r,
			message: simulacao ? undefined : `Plano contábil sincronizado: ${r.incluidas} conta(s) incluída(s), ${r.alteradas} alterada(s) e ${r.ligadas} ligada(s) ao plano financeiro${r.conflitos ? `; ${r.conflitos} não copiada(s) por conflito` : ''}.`,
		});
	} catch (erro) {
		responderErro(res, erro, 'sincronizar com o plano financeiro');
	}
};

/** POST /plano_contabil/gerar_identico — apaga e recria o plano contábil a partir do plano financeiro (174.01; ?simular=1 não grava). */
module.exports.gerarIdentico = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.gerar)) return;
		const r = await planos.gerarIdentico(req, { simular: simulando(req) });
		if (!r.simulacao) {
			await auditoria.registrar(req, {
				...LOG, registroId: 0, acao: 'A', rotulos: { plano: 'Plano contábil' },
				antes: { plano: `${r.contabil.toLocaleString('pt-BR')} conta(s)` },
				depois: { plano: `${r.financeiro.toLocaleString('pt-BR')} conta(s), cópia do plano financeiro` },
				descricao: 'Gerar plano contábil idêntico ao plano financeiro',
			});
		}
		res.json({ ...r, message: r.simulacao ? undefined : `Plano contábil gerado: ${r.financeiro.toLocaleString('pt-BR')} conta(s) copiadas do plano financeiro.` });
	} catch (erro) {
		responderErro(res, erro, 'gerar o plano contábil idêntico');
	}
};

/** POST /plano_contabil/ajustar_estrutura — completa os códigos no padrão 00.00.000.000.0000.0000 (?simular=1 não grava). */
module.exports.ajustarEstrutura = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.alterar)) return;
		const r = await planos.ajustarEstrutura(req, { simular: simulando(req) });
		if (!r.simulacao && r.mudancas.length) {
			await auditoria.registrarLote(req, r.mudancas.map((m) => ({
				...LOG, registroId: m.codigo, acao: 'A', rotulos: { cod_contabil: 'Código contábil' },
				antes: { cod_contabil: m.de }, depois: { cod_contabil: m.para }, descricao: `${m.para} - ${m.nome} (Ajustar estrutura do código)`,
			})));
		}
		const { mudancas, ...resposta } = r;
		res.json({ ...resposta, message: r.simulacao ? undefined : `Estrutura ajustada: ${r.alteradas.toLocaleString('pt-BR')} código(s) alterado(s).` });
	} catch (erro) {
		responderErro(res, erro, 'ajustar a estrutura do código');
	}
};

module.exports.LOG = LOG;
