const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const helper = require('../../utils/helper.util');
const { compilar, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const filtros = require('../../controllers/vendas/composicao_despesa_filtros');
const { ratearDespesa } = require('../fiscal/tributacao/calculo/rateio');

/*
 * Vendas > Cadastros > Composição de outras despesas acessórias (SAX desktop: VENDAS/CompOutrasDesp.pas,
 * VENDAS/CadCompOutrasDesp.pas; usada no faturamento por _Shared/EditOutrasDesp.pas): regras do cadastro, sem HTTP.
 *   - descrição obrigatória, como digitada (maiúsculas e minúsculas), até 50 caracteres, sem repetir (sem diferenciar
 *     maiúsculas, nem espaços nas pontas);
 *   - tipo O = outra (só soma em outras despesas), A = aduaneira (despesa aduaneira repartida nos itens da nota),
 *     I = IOF (IOF da nota); situação A = ativa, I = inativa (não oferecida em faturamentos novos);
 *   - despesa usada em faturamento (desp_fatur de nota que existe) não é excluída: o caminho é inativar;
 *     a exclusão de várias é tudo ou nada;
 *   - banco sem a coluna SITUACAO (script_composicao_outras_despesas.sql não aplicado) lista todas como ativas e
 *     recusa inativar, com o aviso de atualizar o banco.
 * As regras quebradas viram ErroComposicao com o tipo do problema.
 */

const TAMANHO_DESCRICAO = 50;
const TIPOS = { O: 'Outra', A: 'Aduaneira', I: 'IOF' };
const SITUACOES = { A: 'Ativa', I: 'Inativa' };

/** Regra não atendida. tipo: 'invalido' | 'nao_encontrado' | 'em_uso' | 'sem_tabela'. */
class ErroComposicao extends Error {
	constructor(tipo, mensagem, detalhes = {}) {
		super(mensagem);
		this.tipo = tipo;
		this.detalhes = detalhes;
	}
}

const SEM_TABELA = 'O banco desta empresa não tem a composição de outras despesas. Atualize o banco pelo MaestriaTech desktop e tente de novo.';
const SEM_SITUACAO = 'O banco desta empresa ainda não permite inativar despesas. Atualize o banco pelo MaestriaTech desktop e tente de novo.';

const P = () => bancoEmpresa.banco('principal');
const codigoReal = (valor) => Number(helper.verificarDecodificarPk(valor)) || 0;
const consultar = (sql, replacements = {}) => principal.query(sql, { replacements, type: QueryTypes.SELECT });
const codigoDoErro = (erro) => erro && ((erro.original && erro.original.code) || (erro.parent && erro.parent.code) || erro.code);
const dataIso = (v) => {
	if (!v) return '';
	const t = v instanceof Date ? v.toISOString() : String(v);
	return t.slice(0, 10) > '1900-01-01' ? t.slice(0, 10) : '';
};

// Colunas que mudam entre versões do banco (lidas uma vez por empresa)
const estruturaCache = bancoEmpresa.porEmpresa(() => ({}));
async function estrutura() {
	const cache = estruturaCache();
	if (!cache.pronta) {
		const tabela = await consultar("SHOW TABLES LIKE 'comp_outras_desp'");
		cache.tabela = tabela.length > 0;
		cache.situacao = cache.tabela && (await consultar("SHOW COLUMNS FROM comp_outras_desp LIKE 'SITUACAO'")).length > 0;
		cache.pronta = true;
	}
	if (!cache.tabela) throw new ErroComposicao('sem_tabela', SEM_TABELA);
	return cache;
}

/** Lê e limpa o que veio da tela; devolve os dados e os problemas que não dependem do banco. */
function lerDados(corpo, { criando }) {
	const dados = {
		descricao: String(corpo.descricao ?? '').trim().replace(/\s+/g, ' '),
		tipo: String(corpo.tipo ?? (criando ? 'O' : '')).trim().toUpperCase(),
	};
	if (corpo.situacao !== undefined) dados.situacao = String(corpo.situacao).trim().toUpperCase();
	const problemas = [];
	if (!dados.descricao) problemas.push('Informe a descrição da despesa.');
	else if (dados.descricao.length > TAMANHO_DESCRICAO) problemas.push(`A descrição deve ter até ${TAMANHO_DESCRICAO} caracteres.`);
	// A coluna é latin1: caracteres fora dela (emojis, símbolos) seriam gravados como "?"
	else if (/[^\u0000-ÿ]/.test(dados.descricao)) problemas.push('A descrição tem caracteres que não podem ser gravados (emojis ou símbolos especiais).');
	if (!TIPOS[dados.tipo]) problemas.push('Escolha o tipo da despesa: Outra, Aduaneira ou IOF.');
	if (dados.situacao !== undefined && !SITUACOES[dados.situacao]) problemas.push('Situação inválida (use A = ativa ou I = inativa).');
	return { dados, problemas };
}

/** Valida tudo e devolve os dados para gravar, ou lança ErroComposicao('invalido') com a lista completa. */
async function validar(corpo, codigoAtual = 0) {
	const { situacao } = await estrutura();
	const { dados, problemas } = lerDados(corpo || {}, { criando: !codigoAtual });
	if (dados.descricao && !problemas.length) {
		const [repetida] = await consultar('SELECT CODIGO codigo, DESCRICAO descricao FROM comp_outras_desp WHERE UPPER(TRIM(DESCRICAO)) = UPPER(:descricao) AND CODIGO <> :codigo LIMIT 1',
			{ descricao: dados.descricao, codigo: codigoAtual });
		if (repetida) problemas.push(`Já existe a despesa "${repetida.descricao}" (código ${helper.verificarCodificarPk(repetida.codigo)}).`);
	}
	if (problemas.length) throw new ErroComposicao('invalido', problemas.join(' '), { erros: problemas });
	if (dados.situacao === 'I' && !situacao) throw new ErroComposicao('sem_tabela', SEM_SITUACAO);
	if (!situacao) delete dados.situacao;
	return dados;
}

/** Registro no formato da tela e do log (código codificado, rótulos do tipo e da situação). */
function formatar(linha) {
	return {
		codigo: helper.verificarCodificarPk(linha.codigo),
		descricao: linha.descricao,
		tipo: linha.tipo,
		tipo_nome: TIPOS[linha.tipo] || 'Outra',
		situacao: linha.situacao || 'A',
	};
}

async function ler(codigo) {
	const { situacao } = await estrutura();
	const [linha] = await consultar(`SELECT CODIGO codigo, DESCRICAO descricao, TIPO tipo, ${situacao ? 'SITUACAO' : "'A'"} situacao
		FROM comp_outras_desp WHERE CODIGO = :codigo`, { codigo });
	return linha ? formatar(linha) : null;
}

async function lerOuFalhar(codigo) {
	const registro = await ler(codigo);
	if (!registro) throw new ErroComposicao('nao_encontrado', `Despesa ${helper.verificarCodificarPk(codigo)} não encontrada.`);
	return registro;
}

/** Ordem da listagem: campos fixos ou col_<chave> das colunas escolhidas; padrão pela descrição, como o desktop. */
const ORDENACOES = { codigo: 'd.CODIGO', descricao: 'd.DESCRICAO', tipo: 'd.TIPO' };
function ordenacao(ordemPedida, extras, situacao) {
	try {
		const pedida = JSON.parse(ordemPedida || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
		if (pedida && pedida.campo === 'situacao') return `${situacao ? 'd.SITUACAO' : "'A'"} ${direcao}, d.DESCRICAO ASC`;
		if (pedida && ORDENACOES[pedida.campo]) return `${ORDENACOES[pedida.campo]} ${direcao}, d.CODIGO ASC`;
		if (pedida && extras.includes(pedida.campo)) return `\`col_${pedida.campo}\` ${direcao}, d.DESCRICAO ASC`;
	} catch (e) { /* ordem inválida: usa a padrão */ }
	return 'd.DESCRICAO ASC, d.CODIGO ASC';
}

/**
 * Listagem: busca (palavras na descrição, ou o código), tipo, situação (sem o parâmetro, só as ativas — o uso das
 * outras telas), filtro avançado, colunas, ordem e página. `filialNf` é a condição das empresas liberadas
 * (" AND nf.FILIAL IN (...)"): os números de uso só contam as notas que o usuário pode ver.
 */
async function listar(q, { permitido, filialNf = '' }) {
	const { situacao } = await estrutura();
	const ctx = { situacao, filialNf };
	const where = [];
	const repl = {};

	const palavras = String(q.texto || '').trim().split(/\s+/).filter(Boolean).slice(0, 10);
	if (palavras.length) {
		const todas = palavras.map((p, i) => { repl[`p${i}`] = `%${p}%`; return `d.DESCRICAO LIKE :p${i}`; }).join(' AND ');
		if (palavras.length === 1 && /^\d+$/.test(palavras[0])) {
			repl.codigo_busca = codigoReal(palavras[0]);
			where.push(`((${todas}) OR d.CODIGO = :codigo_busca)`);
		} else {
			where.push(`(${todas})`);
		}
	}
	const tipo = String(q.tipo || '').toUpperCase();
	if (TIPOS[tipo]) { where.push('d.TIPO = :tipo'); repl.tipo = tipo; }

	const situacaoPedida = q.situacao === undefined ? 'A' : String(q.situacao).toUpperCase();
	if (SITUACOES[situacaoPedida]) {
		if (situacao) { where.push('d.SITUACAO = :situacao'); repl.situacao = situacaoPedida; } else if (situacaoPedida === 'I') where.push('1 = 0');
	}

	if (q.avancado) {
		try {
			const compilado = compilar(q.avancado, filtros.campos(ctx), { permitido });
			if (compilado.sql) { where.push(`(${compilado.sql})`); Object.assign(repl, compilado.repl); }
		} catch (erro) {
			if (erro instanceof ErroFiltro) throw new ErroComposicao('invalido', erro.message, { erros: [erro.message] });
			throw erro;
		}
	}

	const condicao = where.length ? `WHERE ${where.join(' AND ')}` : '';
	const [{ total }] = await consultar(`SELECT COUNT(*) total FROM comp_outras_desp d ${condicao}`, repl);
	if (q.somente_total === '1') return { total: Number(total) };

	const catalogo = filtros.colunas(ctx);
	const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas).filter((c) => catalogo[c].sql) : [];
	const selecaoExtras = extras.map((c) => `, ${catalogo[c].sql} \`col_${c}\``).join('');
	const limite = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const pagina = limite > 0 ? ` LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';

	const linhas = await consultar(`SELECT d.CODIGO codigo, d.DESCRICAO descricao, d.TIPO tipo, ${situacao ? 'd.SITUACAO' : "'A'"} situacao${selecaoExtras}
		FROM comp_outras_desp d ${condicao} ORDER BY ${ordenacao(q.ordem, extras, situacao)}${pagina}`, repl);
	const data = linhas.map((l) => {
		const registro = formatar(l);
		for (const c of extras) {
			const v = l[`col_${c}`];
			registro[`col_${c}`] = catalogo[c].tipo === 'data' ? dataIso(v) || null : v;
		}
		return registro;
	});
	return { total: Number(total), data };
}

async function incluir(corpo) {
	const dados = await validar(corpo);
	try {
		const [codigo] = await principal.query(dados.situacao
			? 'INSERT INTO comp_outras_desp (DESCRICAO, TIPO, SITUACAO) VALUES (:descricao, :tipo, :situacao)'
			: 'INSERT INTO comp_outras_desp (DESCRICAO, TIPO) VALUES (:descricao, :tipo)',
		{ replacements: dados, type: QueryTypes.INSERT });
		return lerOuFalhar(codigo);
	} catch (erro) {
		throw repetida(erro);
	}
}

/** Devolve { antes, depois } para o log. */
async function alterar(id, corpo) {
	const codigo = codigoReal(id);
	const antes = await lerOuFalhar(codigo);
	const dados = await validar(corpo, codigo);
	const campos = ['DESCRICAO = :descricao', 'TIPO = :tipo'];
	if (dados.situacao) campos.push('SITUACAO = :situacao');
	try {
		await principal.query(`UPDATE comp_outras_desp SET ${campos.join(', ')} WHERE CODIGO = :codigo`, { replacements: { ...dados, codigo }, type: QueryTypes.UPDATE });
	} catch (erro) {
		throw repetida(erro);
	}
	return { antes, depois: await ler(codigo) };
}

// Duas gravações ao mesmo tempo com a mesma descrição: o índice único barra a segunda
function repetida(erro) {
	if (codigoDoErro(erro) === 'ER_DUP_ENTRY') return new ErroComposicao('invalido', 'Já existe uma despesa com esta descrição.', { erros: ['Já existe uma despesa com esta descrição.'] });
	return erro;
}

/** Faturamentos (que existem) de cada despesa, em todas as empresas: Map código -> quantidade. */
async function usos(codigos) {
	const linhas = await consultar(`SELECT df.DESPESA codigo, COUNT(*) qtd FROM ${P()}.desp_fatur df
		JOIN ${P()}.cad_nf nf ON nf.CODIGO = df.FATUR
		WHERE df.DESPESA IN (:codigos) GROUP BY df.DESPESA`, { codigos });
	return new Map(linhas.map((l) => [Number(l.codigo), Number(l.qtd)]));
}

/**
 * Exclui as despesas informadas, tudo ou nada: se alguma não existir ou já tiver sido usada em faturamento, nenhuma
 * é excluída (409 com a lista em `bloqueados`). Devolve os registros excluídos (para o log).
 */
async function excluir(ids) {
	await estrutura();
	const codigos = [...new Set(String(ids).split(',').map(codigoReal).filter((c) => c > 0))];
	if (!codigos.length) throw new ErroComposicao('invalido', 'Informe as despesas a excluir.');

	const registros = (await Promise.all(codigos.map(ler))).filter(Boolean);
	const encontrados = new Set(registros.map((r) => codigoReal(r.codigo)));
	const faltando = codigos.filter((c) => !encontrados.has(c));
	if (faltando.length) throw new ErroComposicao('nao_encontrado', `Despesa(s) não encontrada(s): ${faltando.map(helper.verificarCodificarPk).join(', ')}. Nada foi excluído.`);

	const emUso = await usos(codigos);
	if (emUso.size) {
		const bloqueados = registros.filter((r) => emUso.has(codigoReal(r.codigo))).map((r) => {
			const qtd = emUso.get(codigoReal(r.codigo));
			return { codigo: r.codigo, descricao: r.descricao, usos: [`${qtd.toLocaleString('pt-BR')} faturamento${qtd === 1 ? '' : 's'}`] };
		});
		const lista = bloqueados.map((b) => `${b.descricao} (cód. ${b.codigo}): ${b.usos.join(', ')}`).join('; ');
		throw new ErroComposicao('em_uso', `Nenhuma despesa foi excluída. Já usadas em faturamentos (inative-as em vez de excluir): ${lista}.`, { bloqueados });
	}

	await principal.query('DELETE FROM comp_outras_desp WHERE CODIGO IN (:codigos)', { replacements: { codigos }, type: QueryTypes.DELETE });
	return registros;
}

/**
 * Faturamentos que usam a despesa, com o valor dela em cada um (mais recentes primeiro). `condicaoNf` é a
 * visibilidade do Gerenciador de faturamentos (empresas liberadas, outros vendedores, transações, fornecedores) e
 * `sqlNome(modo, alias)` monta o nome do cliente/fornecedor como no Gerenciador.
 */
async function faturamentos(id, q, { condicaoNf, sqlNome, modo }) {
	const codigo = codigoReal(id);
	const despesa = await lerOuFalhar(codigo);
	const limite = Math.min(Math.max(parseInt(q.limit, 10) || 50, 1), 200);
	const offset = Math.max(parseInt(q.offset, 10) || 0, 0);
	const base = `FROM ${P()}.desp_fatur df JOIN ${P()}.cad_nf nf ON nf.CODIGO = df.FATUR WHERE df.DESPESA = :codigo${condicaoNf}`;
	const [[resumo], linhas] = await Promise.all([
		consultar(`SELECT COUNT(*) total, COALESCE(SUM(df.VALOR), 0) valor ${base}`, { codigo }),
		consultar(`SELECT nf.CODIGO codigo, nf.FILIAL filial, nf.NUMERO_NF numero, nf.SERIE serie, nf.DATA_EMISSAO data_emissao,
			nf.CLI_FOR cli_for, IFNULL(nf.CANCELADA, 'N') cancelada, df.VALOR valor, nf.VALOR_OUTRAS_DESPESAS outras_despesas,
			${sqlNome(modo, 'nf')} nome
			${base} ORDER BY nf.DATA_EMISSAO DESC, nf.CODIGO DESC LIMIT ${limite} OFFSET ${offset}`, { codigo }),
	]);
	return {
		despesa,
		total: Number(resumo.total),
		valor_total: Math.round(Number(resumo.valor) * 100) / 100,
		data: linhas.map((l) => ({
			codigo: helper.verificarCodificarPk(l.codigo),
			filial: Number(l.filial),
			numero: Number(l.numero) || 0,
			serie: Number(l.serie) || 0,
			data_emissao: dataIso(l.data_emissao),
			tipo_destinatario: l.cli_for === 'F' ? 'Fornecedor' : 'Cliente',
			nome: String(l.nome || '').trim(),
			cancelada: l.cancelada === 'S',
			valor: Number(l.valor) || 0,
			outras_despesas: Number(l.outras_despesas) || 0,
		})),
	};
}

/**
 * Composição das outras despesas de um faturamento (só leitura), como a Consulta de faturamentos do desktop
 * (EditOutrasDesp em modo consulta): as despesas gravadas na nota com o valor de cada uma, os subtotais por tipo e os
 * valores da nota (outras despesas, despesa aduaneira e IOF). `condicaoNf` é a visibilidade do Gerenciador de
 * faturamentos: nota fora dela responde 404, como a leitura do faturamento.
 */
async function doFaturamento(id, { condicaoNf }) {
	const codigo = codigoReal(id);
	const { situacao } = await estrutura();
	const [nota] = codigo ? await consultar(`SELECT nf.CODIGO codigo, nf.NUMERO_NF numero, nf.SERIE serie, nf.VALOR_OUTRAS_DESPESAS outras_despesas,
		nf.DESP_ADUAN despesa_aduaneira, nf.IOF iof FROM ${P()}.cad_nf nf WHERE nf.CODIGO = :codigo${condicaoNf}`, { codigo }) : [];
	if (!nota) throw new ErroComposicao('nao_encontrado', 'Faturamento não encontrado.');
	// Sem misturar textos na consulta (as colunas são latin1): a despesa que não existe mais é nomeada aqui
	const linhas = await consultar(`SELECT df.DESPESA codigo, d.DESCRICAO descricao, IFNULL(d.TIPO, 'O') tipo, ${situacao ? "IFNULL(d.SITUACAO, 'A')" : "'A'"} situacao, df.VALOR valor
		FROM ${P()}.desp_fatur df LEFT JOIN ${P()}.comp_outras_desp d ON d.CODIGO = df.DESPESA
		WHERE df.FATUR = :codigo ORDER BY d.DESCRICAO IS NULL, d.DESCRICAO`, { codigo });
	const centavos = (v) => Math.round((Number(v) || 0) * 100);
	const porTipo = { A: 0, I: 0, O: 0 };
	const despesas = linhas.map((l) => {
		const tipo = TIPOS[l.tipo] ? l.tipo : 'O';
		porTipo[tipo] += centavos(l.valor);
		const descricao = l.descricao === null || l.descricao === undefined ? `Despesa ${l.codigo} (excluída)` : l.descricao;
		return { ...formatar({ ...l, descricao, tipo }), valor: centavos(l.valor) / 100 };
	});
	const total = porTipo.A + porTipo.I + porTipo.O;
	return {
		faturamento: helper.verificarCodificarPk(nota.codigo),
		numero: Number(nota.numero) || 0,
		serie: Number(nota.serie) || 0,
		outras_despesas: centavos(nota.outras_despesas) / 100,
		despesa_aduaneira: centavos(nota.despesa_aduaneira) / 100,
		iof: centavos(nota.iof) / 100,
		despesas,
		subtotais: { aduaneira: porTipo.A / 100, iof: porTipo.I / 100, outra: porTipo.O / 100 },
		total: total / 100,
		// A nota foi alterada depois de compor (ou o valor foi digitado sem a composição): o total não bate
		diferenca: despesas.length ? (centavos(nota.outras_despesas) - total) / 100 : 0,
	};
}

/*
 * Outras despesas na gravação da nota (nota de entrada do SAX Web), como o faturamento do desktop (NF.pas: botão da
 * composição ao lado de "Outras despesas", EditOutrasDesp; TotalizaProd l. 18140-18207):
 *   - o valor de outras despesas é digitado direto ou vem da composição (corpo.composicao_despesas: [{ despesa, valor }]);
 *     com a composição, a soma das despesas tem de bater com o valor informado (ou passa a ser o valor, sem ele);
 *   - a soma das aduaneiras vira a despesa aduaneira da nota e a do IOF o IOF da nota (as duas já estão dentro de
 *     outras despesas: não somam de novo no total);
 *   - outras despesas, aduaneira e IOF são repartidas entre os itens pelo líquido de cada um (2 casas, sobra no
 *     último item com valor), pela mesma função do cálculo de impostos;
 *   - só despesas que existem e estão ativas; valores sem negativo; grava em desp_fatur só as de valor > 0
 *     (o desktop grava também as marcadas com zero).
 */
const centavosDe = (v) => Math.round((Number(v) || 0) * 100);
const lerValor = (v) => {
	if (v === null || v === undefined || v === '') return null;
	const n = typeof v === 'number' ? v : parseFloat(String(v).replace(',', '.'));
	return Number.isFinite(n) ? n : NaN;
};
const brl = (v) => (Number(v) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

/**
 * Confere as outras despesas e a composição do corpo da nota e reparte pelos itens.
 * @param {object} corpo corpo da gravação (valor_outras_despesas, composicao_despesas)
 * @param {number[]} liquidos líquido de cada item (produtos − desconto), na ordem dos itens
 * @returns {Promise<{ erros: string[], dados: null | { outras, aduaneira, iof, despesas: {codigo, valor}[], itens: {outras, aduaneira, iof}[] } }>}
 *   dados = null quando a nota não tem outras despesas (nada a gravar além do padrão)
 */
async function paraNota(corpo, liquidos) {
	const erros = [];
	const informado = lerValor(corpo && corpo.valor_outras_despesas);
	const lista = Array.isArray(corpo && corpo.composicao_despesas) ? corpo.composicao_despesas : [];
	if (Number.isNaN(informado)) erros.push('Outras despesas: valor inválido.');
	else if (informado !== null && informado < 0) erros.push('Outras despesas: o valor não pode ser negativo.');

	const porTipo = { A: 0, I: 0, O: 0 };
	const despesas = [];
	let soma = 0;
	if (lista.length) {
		const linhas = lista.map((d, i) => ({ n: i + 1, codigo: codigoReal(d && (d.despesa ?? d.codigo)), valor: lerValor(d && d.valor) }));
		const codigos = [...new Set(linhas.map((l) => l.codigo).filter(Boolean))];
		let cadastro = new Map();
		try {
			const { situacao } = await estrutura();
			const achadas = codigos.length ? await consultar(`SELECT CODIGO codigo, DESCRICAO descricao, TIPO tipo, ${situacao ? "IFNULL(SITUACAO, 'A')" : "'A'"} situacao
				FROM ${P()}.comp_outras_desp WHERE CODIGO IN (:codigos)`, { codigos }) : [];
			cadastro = new Map(achadas.map((d) => [Number(d.codigo), d]));
		} catch (erro) {
			if (erro instanceof ErroComposicao) return { erros: [...erros, erro.message], dados: null };
			throw erro;
		}
		const vistas = new Set();
		for (const l of linhas) {
			const rotulo = `Composição de outras despesas, linha ${l.n}`;
			if (!l.codigo) { erros.push(`${rotulo}: informe a despesa.`); continue; }
			const d = cadastro.get(l.codigo);
			const nome = d ? `"${String(d.descricao || '').trim()}"` : `${l.codigo}`;
			if (!d) erros.push(`${rotulo}: a despesa ${l.codigo} não está cadastrada.`);
			else if (d.situacao === 'I') erros.push(`${rotulo}: a despesa ${nome} está inativa.`);
			if (vistas.has(l.codigo)) erros.push(`${rotulo}: a despesa ${nome} foi informada mais de uma vez.`);
			vistas.add(l.codigo);
			if (l.valor === null || Number.isNaN(l.valor)) erros.push(`${rotulo}: informe o valor da despesa ${nome}.`);
			else if (l.valor < 0) erros.push(`${rotulo}: o valor da despesa ${nome} não pode ser negativo.`);
			if (!d || l.valor === null || Number.isNaN(l.valor) || l.valor < 0) continue;
			const c = centavosDe(l.valor);
			soma += c;
			porTipo[TIPOS[d.tipo] ? d.tipo : 'O'] += c;
			if (c > 0) despesas.push({ codigo: l.codigo, valor: c / 100 });
		}
		if (!erros.length && informado !== null && Math.abs(centavosDe(informado) - soma) > 0) {
			erros.push(`A soma da composição (${brl(soma / 100)}) é diferente do valor de outras despesas (${brl(informado)}).`);
		}
	}
	const outras = lista.length ? soma / 100 : centavosDe(informado) / 100;
	if (!erros.length && outras > 0 && !(liquidos || []).some((v) => Number(v) > 0)) {
		erros.push('Outras despesas precisam de pelo menos um item com valor na nota, para serem repartidas entre os itens.');
	}
	if (erros.length || !(outras > 0)) return { erros, dados: null };

	const aduaneira = porTipo.A / 100;
	const iof = porTipo.I / 100;
	const parte = { outras: ratearDespesa(liquidos, outras), aduaneira: ratearDespesa(liquidos, aduaneira), iof: ratearDespesa(liquidos, iof) };
	return {
		erros,
		dados: { outras, aduaneira, iof, despesas, itens: liquidos.map((_, i) => ({ outras: parte.outras[i], aduaneira: parte.aduaneira[i], iof: parte.iof[i] })) },
	};
}

/** Grava a composição da nota (desp_fatur), dentro da transação da gravação da nota. */
async function gravarNaNota(nota, despesas, { transaction }) {
	for (const d of despesas || []) {
		await principal.query(`INSERT INTO ${P()}.desp_fatur (DESPESA, FATUR, VALOR) VALUES (:despesa, :nota, :valor)`,
			{ type: QueryTypes.INSERT, replacements: { despesa: d.codigo, nota, valor: d.valor.toFixed(2) }, transaction });
	}
}

module.exports = { ErroComposicao, TIPOS, SITUACOES, lerDados, validar, ler: lerOuFalhar, listar, incluir, alterar, usos, excluir, faturamentos, doFaturamento, paraNota, gravarNaNota };
