const { Op, QueryTypes } = require('sequelize');
const dbFinanceiro = require('../../databases/sq_financeiro');
const DreModelo = require('../../models/financeiro/dre_modelo');
const DreModeloBloco = require('../../models/financeiro/dre_modelo_bloco');
const DreModeloBlocoConta = require('../../models/financeiro/dre_modelo_bloco_conta');
const DreModeloBlocoFormula = require('../../models/financeiro/dre_modelo_bloco_formula');
const DreVariavel = require('../../models/financeiro/dre_variavel');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const calculo = require('../../services/financeiro/dre_calculo');
const dre = require('../../services/financeiro/dre');
const listagem = require('../../services/financeiro/dre_listagem');
const filtrosModelo = require('./dre_modelo_filtros');
const blocoVariavel = require('../../services/financeiro/dre_bloco_variavel');
const filtrosPadrao = require('../../services/financeiro/dre_filtros_padrao');

const { ErroDre } = calculo;

/*
 * Financeiro > Modelos de DRE (cadastro) e a apuração do DRE Gerencial de um modelo.
 * A consulta (GET da lista e do modelo) não é barrada: a lista de modelos também serve ao DRE Gerencial.
 * As contas de cada bloco ficam pelo código interno do plano financeiro (plano_financeiro.CODIGO).
 */

// Cadastros > Colaboradores > Configurar Permissões > Financeiro > Movimentação > 1005 - Modelos de DRE
//   e 149 - Análise financeira > 149.01 Acessar (DRE Gerencial: apuração, títulos, valores digitados)
const PERMISSAO = {
	novo: { codigo: '1005.02', item: '1005 - Modelos de DRE', funcao: 'Novo (1005.02)', acao: 'cadastrar modelos de DRE' },
	alterar: { codigo: '1005.03', item: '1005 - Modelos de DRE', funcao: 'Alterar (1005.03)', acao: 'alterar modelos de DRE' },
	excluir: { codigo: '1005.04', item: '1005 - Modelos de DRE', funcao: 'Excluir (1005.04)', acao: 'excluir modelos de DRE' },
	dre: { codigo: '149.01', item: '149 - Análise financeira', funcao: 'Acessar (149.01)', acao: 'acessar o DRE Gerencial' },
};
const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Movimentação';
const STATUS = { invalido: 422, nao_encontrado: 404, proibido: 403, em_uso: 409 };
const ORDENACOES = ['codigo', 'nome', 'descricao', 'data_cadastro', 'ativo'];

/** 403 com o caminho da permissão; null quando o usuário pode. */
async function barrar(req, res, p) {
	if (await helper.verificarPermissao(p.codigo, req.userId)) return null;
	return res.status(403).json({
		message: `Você não tem permissão para ${p.acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; ${p.item} &gt; Marcar ${p.funcao}</small>`,
		permissao: p.codigo,
	});
}

function responderErro(res, erro, contexto) {
	if (erro instanceof ErroDre) return res.status(STATUS[erro.tipo] || 422).json({ message: erro.message, ...erro.detalhes });
	console.error(`Modelos de DRE: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Erro ao ${contexto}.` });
}

// Auditoria (xlog.log_alteracao): nomes dos campos como aparecem na tela
const LOG = {
	tabela: 'dre_modelo',
	entidade: 'Modelo de DRE',
	rotulos: { nome: 'Nome do modelo', descricao: 'Descrição / finalidade', ativo: 'Cadastro ativo', blocos: 'Estrutura e blocos do DRE', ...filtrosPadrao.ROTULOS_LOG },
};

/** Variáveis do bloco no texto do histórico: "variável cmv" ou "variáveis +faturamento -frete". */
function textoVariaveis(variaveis) {
	const nome = (v) => v.variavel_identificador || v.variavel_id;
	if (variaveis.length === 1 && variaveis[0].operador === '+') return `variável ${nome(variaveis[0])}`;
	return `variáveis ${variaveis.map((v) => `${v.operador}${nome(v)}`).join(' ')}`;
}

/** Modelo com os blocos em texto (um por linha da estrutura) e os filtros padrão (com os nomes), para comparar antes e depois. */
async function modeloParaLog(codigo) {
	try {
		const modelo = await dre.carregarModelo(codigo);
		const planos = new Map((await dre.planos()).map((p) => [Number(p.CODIGO), p]));
		const filtros = await filtrosPadrao.paraLog(await filtrosPadrao.ler(codigo));
		return {
			codigo: modelo.codigo, nome: modelo.nome, descricao: modelo.descricao || '', ativo: modelo.ativo,
			blocos: modelo.blocos.map((b) => {
				const formula = b.formula.map((f) => `${f.operador}${f.bloco_ordem}`).join(' ');
				const detalhe = [
					calculo.usaParte(b, 'contas') && b.contas.length ? 'contas ' + b.contas.map((c) => (planos.get(c) ? planos.get(c).COD_CONTABIL : c)).join(', ') : '',
					calculo.usaParte(b, 'variavel') && b.variaveis.length ? textoVariaveis(b.variaveis) : '',
					formula && b.tipo === 'misto' ? `fórmula ${formula}` : formula,
				].filter(Boolean).join(' | ');
				const marcas = [`sinal ${b.sinal}`, b.destaque ? 'destaque' : '', b.base_percentual ? 'base do %' : ''].filter(Boolean).join(', ');
				return `${b.ordem}. ${b.nome} (${calculo.TIPOS_BLOCO[b.tipo] || b.tipo}, ${marcas}) ${detalhe}`.trim();
			}).join('; '),
			...filtros,
		};
	} catch (e) {
		if (!(e instanceof ErroDre)) console.error('Auditoria: falha ao ler o modelo de DRE', codigo, e);
		return null;
	}
}

/**
 * Lê e confere os blocos enviados; devolve os blocos prontos para gravar (contas pelo código interno do plano).
 * Aceita a conta pelo código interno (número) ou pelo código contábil (texto com ponto, formato antigo).
 * Conta e variável inativas já usadas continuam valendo (aparecem com o selo "inativa" na tela).
 */
async function prepararBlocos(blocos) {
	if (blocos === undefined) return undefined;
	const problemas = calculo.validarBlocos(blocos);
	if (!Array.isArray(blocos)) throw new ErroDre('invalido', problemas.join(' '), { erros: problemas });

	const planos = await dre.planos();
	const porCodigo = new Map(planos.map((p) => [Number(p.CODIGO), p]));
	const porContabil = new Map(planos.map((p) => [String(p.COD_CONTABIL), p]));
	const idsVariaveis = [...new Set(blocos.filter((b) => calculo.usaParte(b, 'variavel')).flatMap((b) => blocoVariavel.lerDoBloco(b).map((v) => v.variavel_id)).filter((v) => v > 0))];
	const aceitaVarias = await blocoVariavel.temTabela();
	const variaveis = idsVariaveis.length ? await DreVariavel.findAll({ where: { codigo: { [Op.in]: idsVariaveis } } }) : [];
	const existentes = new Set(variaveis.map((v) => Number(v.codigo)));
	if (blocos.filter((b) => b && (b.base_percentual === true || b.base_percentual === 'S')).length > 1) problemas.push('Marque só um bloco como base do percentual.');

	const prontos = blocos.map((b, i) => {
		b = b || {};
		const ordem = parseInt(b.ordem, 10) || (i + 1);
		const tipo = calculo.tipoDoBloco(b);
		const usa = (parte) => calculo.usaParte({ tipo }, parte);
		const contas = [];
		if (usa('contas') && Array.isArray(b.contas)) {
			const faltando = [];
			b.contas.forEach((c) => {
				const texto = String(c).trim();
				const plano = /^\d+$/.test(texto) ? porCodigo.get(Number(texto)) : porContabil.get(texto);
				if (plano) contas.push(Number(plano.CODIGO));
				else faltando.push(texto);
			});
			if (faltando.length) problemas.push(`Bloco ${ordem}: conta(s) que não existem no plano financeiro: ${faltando.join(', ')}.`);
		}
		const doBloco = usa('variavel') ? blocoVariavel.lerDoBloco(b).filter((v) => v.variavel_id) : [];
		if (doBloco.some((v) => !existentes.has(v.variavel_id))) problemas.push(`Bloco ${ordem}: ${doBloco.length > 1 ? 'uma das variáveis escolhidas' : 'a variável escolhida'} não existe mais.`);
		if (!aceitaVarias && (doBloco.length > 1 || doBloco.some((v) => v.operador === '-'))) {
			problemas.push(`Bloco ${ordem}: para usar mais de uma variável ou subtrair, o banco de dados precisa ser atualizado (abra o MaestriaTech desktop para aplicar a atualização).`);
		}
		return {
			ordem,
			nome: String(b.nome || '').trim().slice(0, 150),
			tipo,
			sinal: b.sinal === '-' ? '-' : '+',
			destaque: b.destaque === true || b.destaque === 'S' ? 'S' : 'N',
			base_percentual: b.base_percentual === true || b.base_percentual === 'S' ? 'S' : 'N',
			// Primeira variável também na coluna antiga (base ou API sem a tabela de variáveis do bloco)
			variavel_id: doBloco.length ? doBloco[0].variavel_id : null,
			variaveis: doBloco,
			contas: [...new Set(contas)],
			formula: usa('formula') && Array.isArray(b.formula)
				? b.formula.map((f) => ({ bloco_ordem: parseInt(f.bloco_ordem, 10), operador: f.operador === '-' ? '-' : '+' })) : [],
		};
	});
	if (problemas.length) {
		const lista = [...new Set(problemas)];
		throw new ErroDre('invalido', lista.join(' '), { erros: lista });
	}
	return prontos.sort((a, b) => a.ordem - b.ordem);
}

async function gravarBlocos(codigo, blocos, transaction) {
	await DreModeloBloco.destroy({ where: { dre_modelo_id: codigo }, transaction }); // contas, fórmulas e variáveis vão junto (CASCADE)
	for (const b of blocos) {
		const bloco = await DreModeloBloco.create({
			dre_modelo_id: codigo, ordem: b.ordem, nome: b.nome, tipo: b.tipo, sinal: b.sinal,
			destaque: b.destaque, base_percentual: b.base_percentual, variavel_id: b.variavel_id,
		}, { transaction });
		if (b.contas.length) await DreModeloBlocoConta.bulkCreate(b.contas.map((plano) => ({ bloco_id: bloco.codigo, plano_id: plano })), { transaction });
		await blocoVariavel.gravar(bloco.codigo, b.variaveis, transaction);
		if (b.formula.length) await DreModeloBlocoFormula.bulkCreate(b.formula.map((f) => ({ bloco_id: bloco.codigo, ...f })), { transaction });
	}
}

/**
 * Modelo no formato da tela: blocos com as contas (código, código contábil, nome, ativa) e as variáveis, e os filtros
 * padrão do DRE com os nomes (filtros_padrao null e filtros_padrao_disponivel false em base sem as colunas).
 */
async function modeloParaTela(req, codigo) {
	const modelo = await dre.carregarModelo(codigo);
	const [completo] = await dbFinanceiro.query('SELECT DATA_CADASTRO data_cadastro FROM dre_modelo WHERE CODIGO = :codigo', { replacements: { codigo }, type: QueryTypes.SELECT });
	const planos = new Map((await dre.planos()).map((p) => [Number(p.CODIGO), p]));
	const filtros = await filtrosPadrao.detalhar(req, await filtrosPadrao.ler(codigo));
	return {
		codigo: modelo.codigo, nome: modelo.nome, descricao: modelo.descricao, ativo: modelo.ativo, data_cadastro: completo ? completo.data_cadastro : null,
		filtros_padrao: filtros,
		filtros_padrao_disponivel: await filtrosPadrao.temColunas(),
		blocos: modelo.blocos.map((b) => ({
			codigo: b.codigo, ordem: b.ordem, nome: b.nome, tipo: b.tipo, sinal: b.sinal || '+', destaque: b.destaque, base_percentual: b.base_percentual,
			variavel_id: b.variavel_id || null, variavel_identificador: b.variavel_identificador || null, variavel_nome: b.variavel_nome || null,
			variavel_ativo: b.variavel_ativo || null, variavel_origem: b.variavel_origem || null,
			variaveis: b.variaveis.map((v) => ({
				variavel_id: v.variavel_id, operador: v.operador, identificador: v.variavel_identificador || null, nome: v.variavel_nome || null,
				ativo: v.variavel_ativo === 'N' ? 'N' : 'S', origem: v.variavel_origem || null,
			})),
			contas: b.contas,
			contas_detalhe: b.contas.map((c) => {
				const p = planos.get(c);
				return p ? { codigo: c, cod_contabil: p.COD_CONTABIL, nome: p.NOME, ativo: p.ATIVO === 'N' ? 'N' : 'S' } : { codigo: c, cod_contabil: '', nome: '(conta removida do plano)', ativo: 'N' };
			}),
			formula: b.formula,
		})),
	};
}

const codigoDe = (valor) => Number(helper.verificarDecodificarPk(valor)) || 0;

/** GET /dre_modelo — listagem (texto, ativo, avancado, somente_total, colunas, ordem, offset, limit). */
module.exports.index = async function (req, res) {
	try {
		await blocoVariavel.temTabela();
		await filtrosPadrao.temColunas(); // a coluna e o campo "Filtros padrão" só entram no catálogo com as colunas no banco
		res.json(await listagem.listar(DreModelo, req.query, { filtros: filtrosModelo, textos: ['codigo', 'nome', 'descricao'], ordenacoes: ORDENACOES }));
	} catch (erro) {
		responderErro(res, erro, 'listar os modelos de DRE');
	}
};

/** GET /dre_modelo/filtros — catálogo do filtro avançado. */
module.exports.filtros = async (req, res) => {
	await Promise.all([filtrosPadrao.temColunas(), blocoVariavel.temTabela()]).catch(() => false);
	return filtrosModelo.catalogo(req, res);
};

/** GET /dre_modelo/empresas — empresas liberadas ao usuário, para o card "Filtros padrão no DRE" do cadastro. */
module.exports.empresas = async function (req, res) {
	try {
		const { empresas, todas_liberadas } = await dre.empresasLiberadas(req);
		res.json({ total: empresas.length, todas_liberadas, filtros_padrao_disponivel: await filtrosPadrao.temColunas(), data: empresas });
	} catch (erro) {
		responderErro(res, erro, 'carregar as empresas');
	}
};

/** GET /dre_modelo/contas — plano financeiro inteiro (ativo e inativo) para o editor de blocos. */
module.exports.contas = async function (req, res) {
	try {
		const planos = await dre.planos();
		res.json({ total: planos.length, data: planos.map((p) => ({ codigo: Number(p.CODIGO), cod_contabil: p.COD_CONTABIL, nome: p.NOME, ativo: p.ATIVO === 'N' ? 'N' : 'S', tipo: p.TIPO, receita_despesa: p.RECEITA_DESPESA })) });
	} catch (erro) {
		responderErro(res, erro, 'carregar o plano financeiro');
	}
};

module.exports.read = async function (req, res) {
	try {
		res.json(await modeloParaTela(req, codigoDe(req.params.id)));
	} catch (erro) {
		responderErro(res, erro, 'carregar o modelo de DRE');
	}
};

module.exports.create = async function (req, res) {
	if (await barrar(req, res, PERMISSAO.novo)) return;
	const transaction = await dbFinanceiro.transaction();
	try {
		const { nome, descricao, ativo } = req.body || {};
		const problemas = [];
		if (!String(nome || '').trim()) problemas.push('Informe o nome do modelo.');
		let blocos = [];
		try { blocos = (await prepararBlocos(req.body ? req.body.blocos || [] : [])) || []; } catch (e) { if (e instanceof ErroDre) problemas.push(...(e.detalhes.erros || [e.message])); else throw e; }
		let filtros;
		try { filtros = await filtrosPadrao.preparar(req, req.body ? req.body.filtros_padrao : undefined, null); } catch (e) { if (e instanceof ErroDre) problemas.push(...(e.detalhes.erros || [e.message])); else throw e; }
		if (problemas.length) throw new ErroDre('invalido', problemas.join(' '), { erros: problemas });

		const modelo = await DreModelo.create({
			nome: String(nome).trim().slice(0, 150), descricao: descricao ? String(descricao).trim() : null,
			ativo: ativo === 'N' ? 'N' : 'S', data_cadastro: new Date(),
		}, { transaction });
		await gravarBlocos(modelo.codigo, blocos, transaction);
		await filtrosPadrao.gravar(modelo.codigo, filtros, transaction);
		await transaction.commit();
		const depois = await modeloParaLog(modelo.codigo);
		await auditoria.registrar(req, { ...LOG, registroId: modelo.codigo, acao: 'I', depois, descricao: modelo.nome });
		res.status(201).json(await modeloParaTela(req, modelo.codigo));
	} catch (erro) {
		await transaction.rollback().catch(() => null);
		responderErro(res, erro, 'cadastrar o modelo de DRE');
	}
};

module.exports.update = async function (req, res) {
	if (await barrar(req, res, PERMISSAO.alterar)) return;
	const codigo = codigoDe(req.params.id);
	const transaction = await dbFinanceiro.transaction();
	try {
		const modelo = await DreModelo.findOne({ where: { codigo } });
		if (!modelo) throw new ErroDre('nao_encontrado', `Modelo de DRE ${req.params.id} não encontrado.`);
		const { nome, descricao, ativo, blocos } = req.body || {};
		const problemas = [];
		if (nome !== undefined && !String(nome || '').trim()) problemas.push('Informe o nome do modelo.');
		let prontos;
		try { prontos = await prepararBlocos(blocos); } catch (e) { if (e instanceof ErroDre) problemas.push(...(e.detalhes.erros || [e.message])); else throw e; }
		let filtros;
		try { filtros = await filtrosPadrao.preparar(req, (req.body || {}).filtros_padrao, await filtrosPadrao.ler(codigo)); } catch (e) { if (e instanceof ErroDre) problemas.push(...(e.detalhes.erros || [e.message])); else throw e; }
		if (problemas.length) throw new ErroDre('invalido', problemas.join(' '), { erros: problemas });

		const antes = await modeloParaLog(codigo);
		const dados = {};
		if (nome !== undefined) dados.nome = String(nome).trim().slice(0, 150);
		if (descricao !== undefined) dados.descricao = descricao ? String(descricao).trim() : null;
		if (ativo !== undefined) dados.ativo = ativo === 'N' ? 'N' : 'S';
		await modelo.update(dados, { transaction });
		if (prontos) await gravarBlocos(codigo, prontos, transaction);
		await filtrosPadrao.gravar(codigo, filtros, transaction);
		await transaction.commit();
		await auditoria.registrar(req, { ...LOG, registroId: codigo, acao: 'A', antes, depois: await modeloParaLog(codigo), descricao: dados.nome || modelo.nome });
		res.json({ message: `Modelo de DRE ${codigo} atualizado.`, data: await modeloParaTela(req, codigo) });
	} catch (erro) {
		await transaction.rollback().catch(() => null);
		responderErro(res, erro, 'alterar o modelo de DRE');
	}
};

/**
 * DELETE /dre_modelo/:id — um ou vários códigos separados por vírgula, tudo ou nada. O modelo não tem vínculo fora
 * dele (blocos, contas, fórmulas e valores digitados vão junto); código inexistente: nenhum é excluído (404).
 */
module.exports.delete = async function (req, res) {
	if (await barrar(req, res, PERMISSAO.excluir)) return;
	try {
		const codigos = [...new Set(String(req.params.id || '').split(',').map(codigoDe).filter((c) => c > 0))];
		if (!codigos.length) throw new ErroDre('invalido', 'Escolha ao menos um modelo.');
		const encontrados = await DreModelo.findAll({ where: { codigo: { [Op.in]: codigos } } });
		const faltando = codigos.filter((c) => !encontrados.some((m) => Number(m.codigo) === c));
		if (faltando.length) throw new ErroDre('nao_encontrado', `Nenhum modelo foi excluído: não encontrado(s) ${faltando.join(', ')}.`);
		const antes = [];
		for (const c of codigos) antes.push(await modeloParaLog(c));
		await DreModelo.destroy({ where: { codigo: { [Op.in]: codigos } } });
		for (const a of antes.filter(Boolean)) await auditoria.registrar(req, { ...LOG, registroId: a.codigo, acao: 'E', antes: a, descricao: a.nome });
		res.json({ message: codigos.length === 1 ? `Modelo "${encontrados[0].nome}" excluído.` : `${codigos.length} modelos de DRE excluídos.` });
	} catch (erro) {
		responderErro(res, erro, 'excluir o(s) modelo(s) de DRE');
	}
};

// ---------------------------------------------------------------------------------------------------------------
// DRE Gerencial (149.01)

/** GET /dre_modelo/opcoes — empresas liberadas, transações de venda e regime padrão para os filtros do DRE. */
module.exports.opcoes = async function (req, res) {
	if (await barrar(req, res, PERMISSAO.dre)) return;
	try {
		res.json(await dre.opcoes(req));
	} catch (erro) {
		responderErro(res, erro, 'carregar as opções do DRE');
	}
};

/**
 * GET /dre_modelo/:id/filtros_padrao — filtros padrão do modelo para o DRE Gerencial preencher ao escolher o modelo:
 * só as empresas liberadas ao usuário (as demais contadas em empresas_ignoradas) e os códigos que ainda existem.
 */
module.exports.filtrosPadrao = async function (req, res) {
	if (await barrar(req, res, PERMISSAO.dre)) return;
	try {
		res.json(await filtrosPadrao.paraDashboard(req, codigoDe(req.params.id)));
	} catch (erro) {
		responderErro(res, erro, 'carregar os filtros padrão do modelo');
	}
};

/** GET /dre_modelo/:id/apurar — DRE do modelo no período (de, ate, regime, situacao, filial e projeto (listas), centro_custo, transacoes, custo, descontar_devolucoes). */
module.exports.apurar = async function (req, res) {
	if (await barrar(req, res, PERMISSAO.dre)) return;
	try {
		res.json(await dre.apurar(req, codigoDe(req.params.id), req.query));
	} catch (erro) {
		responderErro(res, erro, 'apurar o DRE');
	}
};

/** GET /dre_modelo/:id/titulos?bloco=&periodo= — títulos de contas a pagar/receber que compõem uma linha do DRE. */
module.exports.titulos = async function (req, res) {
	if (await barrar(req, res, PERMISSAO.dre)) return;
	try {
		res.json(await dre.titulos(req, codigoDe(req.params.id), req.query));
	} catch (erro) {
		responderErro(res, erro, 'carregar os títulos da linha do DRE');
	}
};

/** PUT /dre_modelo/:id/valores — grava os valores das variáveis digitadas (por modelo, mês e empresa). */
module.exports.valores = async function (req, res) {
	if (await barrar(req, res, PERMISSAO.dre)) return;
	try {
		const { alteracoes, gravados } = await dre.gravarValores(req, codigoDe(req.params.id), req.body);
		for (const a of alteracoes) {
			await auditoria.registrar(req, {
				tabela: 'dre_variavel_valor', entidade: 'Valor digitado no DRE', registroId: a.registroId, acao: a.antes ? 'A' : 'I',
				antes: a.antes, depois: a.depois, descricao: a.descricao, rotulos: { valor: 'Valor', descricao: 'Modelo, variável, mês e empresa' },
			});
		}
		res.json({ message: gravados ? `${gravados} valor(es) gravado(s).` : 'Nenhum valor mudou.', gravados });
	} catch (erro) {
		responderErro(res, erro, 'gravar os valores digitados do DRE');
	}
};

