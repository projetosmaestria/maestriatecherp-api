const { QueryTypes } = require('sequelize');
const financeiro = require('../../databases/sq_financeiro');
const bancoEmpresa = require('../../utils/banco_empresa');
const helper = require('../../utils/helper.util');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const filtros = require('../../controllers/financeiro/sistema_folha_filtros');

/*
 * Financeiro > Gestão de pessoal > Sistemas de folha (SAX desktop: FINANCEIRO/SistemaFolha.pas e CadSistemaFolha.pas):
 * sistemas de folha de pagamento de fora do SAX cujos códigos de vencimentos/descontos são ligados aos do SAX
 * (Cadastro Vencimentos/Descontos > Referências, tabela itens_planilhaholerit) para importar a planilha de holerites.
 * Regras, sem HTTP:
 *   - tabela financeiro.sistema_folha (ID, DESCRICAO varchar(200));
 *   - descrição obrigatória, até 200 caracteres, como digitada, sem repetir (sem diferenciar maiúsculas): o desktop
 *     acha o sistema pela descrição, e duas iguais ligariam os códigos ao sistema errado;
 *   - a importação do desktop escolhe o layout pela descrição (DOMINIO, PHOLHA ou QUESTOR): a tela mostra qual vale;
 *   - exclusão só sem códigos ligados nos vencimentos/descontos; em uso, nenhuma é excluída (o desktop excluía e
 *     deixava as referências órfãs);
 *   - banco sem a tabela responde com aviso claro, sem criar a tabela.
 * As regras quebradas viram ErroSistemaFolha com o tipo do problema.
 */

class ErroSistemaFolha extends Error {
	constructor(tipo, mensagem, detalhes = {}) {
		super(mensagem);
		this.tipo = tipo;
		this.detalhes = detalhes;
	}
}

const SEM_TABELA = 'O banco desta empresa não tem o cadastro de sistemas de folha. Atualize o banco pelo MaestriaTech desktop e tente de novo.';
const TAMANHO_DESCRICAO = 200;
// Ordenação da listagem: campo da tela -> expressão
const ORDENACOES = { codigo: 's.ID', descricao: 's.DESCRICAO', layout: filtros.LAYOUT };

const codigoReal = (valor) => Number(helper.verificarDecodificarPk(valor)) || 0;
const consultar = (sql, replacements) => financeiro.query(sql, { replacements, type: QueryTypes.SELECT });

/** Layout da importação de holerites do desktop para a descrição (UpperCase do Delphi: só a-z), ou null. */
function layoutDe(descricao) {
	const chave = String(descricao ?? '').trim().replace(/[a-z]/g, (c) => c.toUpperCase());
	return filtros.LAYOUTS[chave] ? chave.toLowerCase() : null;
}

// Tabelas que mudam entre versões do banco (lidas uma vez por empresa)
const estruturaCache = bancoEmpresa.porEmpresa(() => ({}));
async function estrutura() {
	const cache = estruturaCache();
	if (!cache.pronta) {
		const [sistemas, itens] = await Promise.all([
			consultar("SHOW TABLES LIKE 'sistema_folha'"),
			consultar("SHOW TABLES LIKE 'itens_planilhaholerit'"),
		]);
		cache.tabela = sistemas.length > 0;
		cache.itens = itens.length > 0;
		cache.pronta = true;
	}
	if (!cache.tabela) throw new ErroSistemaFolha('sem_tabela', SEM_TABELA);
	return cache;
}

/** Lê e confere o que veio da tela; devolve os dados e os problemas que não dependem do banco. */
function lerDados(corpo = {}) {
	const dados = { descricao: String(corpo.descricao ?? '').trim().replace(/\s+/g, ' ') };
	const problemas = [];
	if (!dados.descricao) problemas.push('Informe a descrição do sistema de folha.');
	else if (dados.descricao.length > TAMANHO_DESCRICAO) problemas.push(`A descrição deve ter até ${TAMANHO_DESCRICAO} caracteres.`);
	return { dados, problemas };
}

/** Valida tudo (inclusive a descrição repetida) e devolve os dados, ou lança ErroSistemaFolha('invalido') com a lista. */
async function validar(corpo, codigoAtual = 0) {
	await estrutura();
	const { dados, problemas } = lerDados(corpo || {});
	if (!problemas.length) {
		const [repetido] = await consultar('SELECT ID codigo FROM sistema_folha WHERE UPPER(TRIM(DESCRICAO)) = UPPER(:descricao) AND ID <> :codigo LIMIT 1',
			{ descricao: dados.descricao, codigo: codigoAtual });
		if (repetido) problemas.push(`Já existe o sistema de folha "${dados.descricao}" (código ${helper.verificarCodificarPk(repetido.codigo)}).`);
	}
	if (problemas.length) throw new ErroSistemaFolha('invalido', problemas.join(' '), { erros: problemas });
	return dados;
}

const CAMPOS_REGISTRO = "s.ID codigo, IFNULL(s.DESCRICAO, '') descricao";
const formatar = (linha) => ({ ...linha, codigo: helper.verificarCodificarPk(linha.codigo), layout: layoutDe(linha.descricao) });

async function ler(codigo) {
	const { itens } = await estrutura();
	const [linha] = await consultar(`SELECT ${CAMPOS_REGISTRO}, ${filtros.colunas({ itens }).vencimentos.sql} vencimentos
		FROM sistema_folha s WHERE s.ID = :codigo`, { codigo });
	return linha ? { ...formatar(linha), vencimentos: Number(linha.vencimentos) } : null;
}

async function lerOuFalhar(codigo) {
	const sistema = await ler(codigo);
	if (!sistema) throw new ErroSistemaFolha('nao_encontrado', `Sistema de folha ${codigo} não encontrado.`);
	return sistema;
}

/** Busca rápida: todas as palavras na descrição, ou o código (como o desktop, até 10 palavras). */
function condicaoTexto(texto, repl) {
	const palavras = String(texto || '').trim().split(/\s+/).filter(Boolean).slice(0, 10);
	if (!palavras.length) return null;
	const partes = palavras.map((p, i) => {
		repl[`palavra${i}`] = `%${p.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
		return `s.DESCRICAO LIKE :palavra${i}`;
	});
	const condicao = `(${partes.join(' AND ')})`;
	if (palavras.length === 1 && /^\d+$/.test(palavras[0])) {
		repl.codigoTexto = codigoReal(palavras[0]);
		return `(${condicao} OR s.ID = :codigoTexto)`;
	}
	return condicao;
}

function condicaoAvancada(avancado, itens) {
	try {
		const compilado = compilar(avancado, filtros.campos({ itens }), { permitido: () => true });
		return compilado.sql ? sqlComValores(compilado, (v) => financeiro.escape(v)) : null;
	} catch (erro) {
		if (erro instanceof ErroFiltro) throw new ErroSistemaFolha('invalido', erro.message, { erros: [erro.message] });
		throw erro;
	}
}

function ordenacao(ordemPedida, extras) {
	try {
		const pedida = JSON.parse(ordemPedida || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
		if (pedida && ORDENACOES[pedida.campo]) return `${ORDENACOES[pedida.campo]} ${direcao}, s.ID ${direcao}`;
		if (pedida && extras.includes(pedida.campo)) return `col_${pedida.campo} ${direcao}, s.DESCRICAO ASC`;
	} catch (e) { /* ordem inválida: usa a padrão */ }
	// Como o desktop: pela descrição
	return 's.DESCRICAO ASC, s.ID ASC';
}

/** Listagem: busca, filtro avançado, colunas, ordem e página. */
async function listar(q = {}) {
	const { itens } = await estrutura();
	const repl = {};
	const where = [condicaoTexto(q.texto, repl), q.avancado ? condicaoAvancada(q.avancado, itens) : null].filter(Boolean);
	const condicao = where.length ? `WHERE ${where.join(' AND ')}` : '';
	const [{ total }] = await consultar(`SELECT COUNT(*) total FROM sistema_folha s ${condicao}`, repl);
	if (q.somente_total === '1') return { total: Number(total) };

	const catalogo = filtros.colunas({ itens });
	const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas).filter((c) => catalogo[c].sql) : [];
	const selectExtras = extras.map((c) => `, ${catalogo[c].sql} col_${c}`).join('');
	const limite = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const pagina = limite > 0 ? `LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';
	const linhas = await consultar(`SELECT ${CAMPOS_REGISTRO}${selectExtras} FROM sistema_folha s ${condicao}
		ORDER BY ${ordenacao(q.ordem, extras)} ${pagina}`, repl);
	return {
		total: Number(total),
		data: linhas.map((l) => {
			const r = formatar(l);
			for (const c of extras) if (r[`col_${c}`] !== null) r[`col_${c}`] = Number(r[`col_${c}`]);
			return r;
		}),
	};
}

async function incluir(corpo) {
	const dados = await validar(corpo);
	const [codigo] = await financeiro.query('INSERT INTO sistema_folha (DESCRICAO) VALUES (:descricao)', { replacements: dados, type: QueryTypes.INSERT });
	return lerOuFalhar(codigo);
}

/** Devolve { antes, depois } para o log. */
async function alterar(id, corpo) {
	const codigo = codigoReal(id);
	const antes = await lerOuFalhar(codigo);
	const dados = await validar(corpo, codigo);
	await financeiro.query('UPDATE sistema_folha SET DESCRICAO = :descricao WHERE ID = :codigo', { replacements: { ...dados, codigo }, type: QueryTypes.UPDATE });
	return { antes, depois: await lerOuFalhar(codigo) };
}

/**
 * Exclui os sistemas informados, tudo ou nada: se algum não existir ou tiver códigos ligados nos
 * vencimentos/descontos, nenhum é excluído. Devolve os registros excluídos (para o log).
 */
async function excluir(ids) {
	await estrutura();
	const codigos = [...new Set(String(ids).split(',').map(codigoReal).filter((c) => c > 0))];
	if (!codigos.length) throw new ErroSistemaFolha('invalido', 'Informe os sistemas de folha a excluir.');

	const registros = (await Promise.all(codigos.map(ler))).filter(Boolean);
	const encontrados = new Set(registros.map((r) => codigoReal(r.codigo)));
	const faltando = codigos.filter((c) => !encontrados.has(c));
	if (faltando.length) throw new ErroSistemaFolha('nao_encontrado', `Sistema(s) de folha não encontrado(s): ${faltando.join(', ')}. Nada foi excluído.`);

	const bloqueados = registros.filter((r) => r.vencimentos > 0).map((r) => ({
		codigo: r.codigo,
		nome: r.descricao,
		usos: [`${r.vencimentos.toLocaleString('pt-BR')} vencimento${r.vencimentos === 1 ? '/desconto' : 's/descontos'}`],
	}));
	if (bloqueados.length) {
		const lista = bloqueados.map((b) => `${b.nome} (cód. ${b.codigo}): ${b.usos.join(', ')}`).join('; ');
		throw new ErroSistemaFolha('em_uso', `Nenhum sistema foi excluído. Com códigos ligados nos vencimentos/descontos: ${lista}. Tire as referências desse sistema no Cadastro Vencimentos/Descontos antes de excluir.`, { bloqueados });
	}

	await financeiro.query('DELETE FROM sistema_folha WHERE ID IN (:codigos)', { replacements: { codigos }, type: QueryTypes.DELETE });
	return registros;
}

module.exports = { ErroSistemaFolha, lerDados, layoutDe, validar, ler: lerOuFalhar, listar, incluir, alterar, excluir };
