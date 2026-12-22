const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Atualizar tabelas espelho (SAX desktop: Configurações > Supervisor, gerarTabelasEspelho em _Shared/Funcoes.pas): deixa
 * a estrutura das tabelas espelho do SPED (<tabela>_espelho) igual à das tabelas de origem, sem apagar as notas:
 * cria a tabela que falta, acrescenta as colunas novas na mesma posição da origem (a sincronização copia com
 * "SELECT *"), acerta o tipo das que mudaram, retira as que a origem não tem mais e cria a chave primária que faltar.
 * Ver scripts_banco/script_espelho_fiscal.sql e docs/sped_fiscal/espelho_fiscal.md.
 *
 * `planejar` só lê e devolve o que seria feito; `atualizar` executa esse plano, com um ALTER TABLE por tabela.
 */

const TABELAS = [
	{ origem: 'cad_nf', chave: 'CODIGO', nome: 'Notas fiscais' },
	{ origem: 'mvto_produtos', chave: 'CODIGO', nome: 'Produtos das notas' },
	{ origem: 'mvto_tributos', chave: 'CODIGO', nome: 'Tributos das notas' },
	{ origem: 'mvto_servicos', chave: 'CODIGO', nome: 'Serviços das notas' },
	{ origem: 'cad_cte', chave: 'ID_CTE', nome: 'Conhecimentos de transporte' },
	{ origem: 'cte_composicao_servico', chave: 'ID', nome: 'Composição do serviço dos CT-e' },
];
const PADROES_SEM_ASPAS = new Set(['CURRENT_TIMESTAMP', 'CURRENT_TIMESTAMP()', 'NOW()', 'NULL']);
const TRAVA = 'saxweb_tabelas_espelho';

class ErroEspelho extends Error {
	constructor(mensagem, status) {
		super(mensagem);
		this.status = status;
	}
}

const consultar = (sql, replacements = {}, transaction = undefined) => principal.query(sql, { replacements, type: QueryTypes.SELECT, transaction });
const nomeSeguro = (nome) => `\`${String(nome).replace(/`/g, '``')}\``;

function valorPadrao(coluna) {
	if (coluna.padrao === null || coluna.padrao === undefined) return '';
	const texto = String(coluna.padrao);
	const literal = PADROES_SEM_ASPAS.has(texto.toUpperCase()) || /^b'[01]*'$/.test(texto) ? texto : principal.escape(texto);
	return ` DEFAULT ${literal}`;
}

/** Definição da coluna igual à da origem, sem AUTO_INCREMENT (o código vem sempre da nota original). */
function definicao(coluna) {
	const texto = coluna.colacao ? ` CHARACTER SET ${coluna.charset} COLLATE ${coluna.colacao}` : '';
	const comentario = coluna.comentario ? ` COMMENT ${principal.escape(coluna.comentario)}` : '';
	return `${nomeSeguro(coluna.nome)} ${coluna.tipo}${texto}${coluna.nulo === 'NO' ? ' NOT NULL' : ' NULL'}${valorPadrao(coluna)}${comentario}`;
}

/** Comparação pura das duas estruturas: o que falta para o espelho ficar igual à origem. */
function comparar(tabela, origem, espelho, temChave) {
	const espelhoTabela = `${tabela.origem}_espelho`;
	if (!espelho.length) {
		return {
			acoes: [{ acao: 'CRIAR_TABELA', coluna: '', tipo: `${origem.length} colunas` }],
			comandos: [`CREATE TABLE ${nomeSeguro(espelhoTabela)} (${[...origem.map(definicao), `PRIMARY KEY (${nomeSeguro(tabela.chave)})`].join(', ')})`],
		};
	}
	const atuais = new Map(espelho.map((c) => [c.nome.toUpperCase(), c]));
	const naOrigem = new Set(origem.map((c) => c.nome.toUpperCase()));
	const acoes = [];
	const partes = [];
	for (const c of espelho.filter((x) => !naOrigem.has(x.nome.toUpperCase()))) {
		acoes.push({ acao: 'REMOVER_COLUNA', coluna: c.nome, tipo: c.tipo });
		partes.push(`DROP COLUMN ${nomeSeguro(c.nome)}`);
	}
	origem.forEach((c, i) => {
		const atual = atuais.get(c.nome.toUpperCase());
		if (!atual) {
			acoes.push({ acao: 'ADICIONAR_COLUNA', coluna: c.nome, tipo: c.tipo });
			partes.push(`ADD COLUMN ${definicao(c)}${i ? ` AFTER ${nomeSeguro(origem[i - 1].nome)}` : ' FIRST'}`);
		} else if (atual.tipo !== c.tipo) {
			acoes.push({ acao: 'ALTERAR_COLUNA', coluna: c.nome, tipo: c.tipo, tipo_atual: atual.tipo });
			partes.push(`MODIFY COLUMN ${definicao(c)}`);
		}
	});
	const comandos = partes.length ? [`ALTER TABLE ${nomeSeguro(espelhoTabela)} ${partes.join(', ')}`] : [];
	if (!temChave) {
		// Comando à parte: com códigos repetidos a chave não é criada, e as colunas precisam ficar certas mesmo assim
		acoes.push({ acao: 'CRIAR_CHAVE', coluna: tabela.chave, tipo: '' });
		comandos.push(`ALTER TABLE ${nomeSeguro(espelhoTabela)} ADD PRIMARY KEY (${nomeSeguro(tabela.chave)})`);
	}
	return { acoes, comandos };
}

async function planejar(transaction) {
	const banco = `${bancoEmpresa.prefixo()}_principal`;
	const nomes = TABELAS.flatMap((t) => [t.origem, `${t.origem}_espelho`]);
	const colunas = await consultar(`SELECT TABLE_NAME tabela, COLUMN_NAME nome, COLUMN_TYPE tipo, IS_NULLABLE nulo, COLUMN_DEFAULT padrao, COLUMN_COMMENT comentario,
			CHARACTER_SET_NAME charset, COLLATION_NAME colacao, COLUMN_KEY chave
		FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = :banco AND TABLE_NAME IN (:nomes) ORDER BY TABLE_NAME, ORDINAL_POSITION`, { banco, nomes }, transaction);
	const daTabela = (nome) => colunas.filter((c) => c.tabela.toLowerCase() === nome);
	return TABELAS.map((t) => {
		const origem = daTabela(t.origem);
		const espelho = daTabela(`${t.origem}_espelho`);
		const base = { tabela: `${t.origem}_espelho`, origem: t.origem, nome: t.nome };
		if (!origem.length) return { ...base, situacao: 'SEM_ORIGEM', acoes: [], comandos: [] };
		const plano = comparar(t, origem, espelho, espelho.some((c) => c.chave === 'PRI'));
		return { ...base, situacao: plano.acoes.length ? 'PENDENTE' : 'ATUALIZADA', ...plano };
	});
}

const mensagemDoErro = (erro) => ((erro.original || erro).errno === 1062
	? 'há códigos repetidos na tabela, e a chave primária não pôde ser criada. Peça ao suporte para aplicar o script do espelho fiscal.'
	: (erro.original || erro).sqlMessage || erro.message);

/** Executa o plano. Erro numa tabela não impede as outras: volta em `erro` e a tela mostra qual falhou. */
async function executarPlano(plano, transaction) {
	const resultado = [];
	for (const t of plano.filter((x) => x.comandos.length)) {
		const feito = { ...t, erro: '', executados: 0 };
		for (const comando of t.comandos) {
			try {
				await principal.query(comando, { transaction });
				feito.executados += 1;
			} catch (erro) {
				console.error(`Tabelas espelho (${t.tabela}):`, erro.message);
				feito.erro = mensagemDoErro(erro);
			}
		}
		resultado.push(feito);
	}
	return resultado;
}

/** Atualiza as tabelas. A transação só segura uma conexão, para a trava do banco impedir duas execuções ao mesmo tempo. */
async function atualizar() {
	return principal.transaction(async (transaction) => {
		const trava = `${TRAVA}_${bancoEmpresa.prefixo()}`.slice(0, 64);
		const [{ obtida }] = await consultar('SELECT GET_LOCK(:trava, 0) obtida', { trava }, transaction);
		if (Number(obtida) !== 1) throw new ErroEspelho('As tabelas espelho já estão sendo atualizadas por outro usuário. Aguarde terminar e consulte de novo.', 409);
		try {
			return await executarPlano(await planejar(transaction), transaction);
		} finally {
			await consultar('SELECT RELEASE_LOCK(:trava) liberada', { trava }, transaction);
		}
	});
}

module.exports = { ErroEspelho, planejar, atualizar, comparar, definicao, TABELAS };
