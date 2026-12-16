const { randomBytes } = require('crypto');
const servidores = require('./servidor');
const { ipValido } = require('./validacao');

const { ErroImplantacao } = servidores;

/*
 * Token da API do SAX Web para um cliente que já tem base (o que antes só o desktop fazia em Parâmetros da API).
 *
 * O portal de chamados (Filial > Dados do APP > "Gerar token da API") informa o IP do servidor e o prefixo do banco; aqui
 * se grava em <prefixo>_principal.parametro_api_sax um token novo, ativo e com tudo liberado (as mesmas regras do token da
 * implantação, services/implantacao/seed/comercio.js), e o portal guarda o token na habilitação do cliente. O login do
 * SAX Web confere esse token em parametro_api_sax (services/geral/api_sax.js).
 *
 * O IP passa pela mesma regra da implantação (IMPLANTACAO_SERVIDORES; DB_LOCAL_HOST em desenvolvimento): a API só manda
 * DB_USER/DB_PASSWORD para servidor liberado. Tokens que já existem na base não são alterados (podem estar em uso por
 * outra integração).
 */

const DESCRICAO = 'API_SAXWEB';
// Bancos que nunca são de cliente
const PROIBIDOS = ['mysql', 'sys', 'information_schema', 'performance_schema'];

const novoToken = () => `mt_${randomBytes(24).toString('hex')}`;

/**
 * Linha de parametro_api_sax com tudo liberado: todas as empresas, marcas, fornecedores, setores e centros de custo e todas
 * as permissões por recurso (CATEGORIA_GET, PEDIDO_POST...). Só entram as colunas que a base tem (bases antigas não têm
 * todas). colunas: Set com os nomes das colunas da tabela. filtrar: false quando quem grava já descarta as colunas que faltam
 * (o gravador da implantação).
 */
function linhaLiberada(token, colunas, { filtrar = true } = {}) {
	const linha = {
		TOKEN: token, DESCRICAO, ATIVO: 'S', PERMITIR_TODAS_EMPRESAS: 'S', PERMITIR_SEM_EMPRESAS: 'S', PERMITIR_TODAS_MARCAS: 'S',
		PERMITIR_TODOS_FORNECEDORES: 'S', PERMITIR_TODOS_SETORES: 'S', PERMITIR_TODOS_CENTROS_CUSTO: 'S', ATUALIZAR_DADOS_CLIENTE_PEDIDO: 'S',
		PRODUTO_FILA: 'DESTACADO', PEDIDO_FILA: 'TODOS', SITUACOES_PEDIDO_COMPRA: '"AI"', SITUACOES_PEDIDO_VENDA: '"AI"', IDENTIFICACAO_PRODUTO: 'CODIGO', USERNAME: '', PASSWORD: '',
	};
	colunas.forEach((coluna) => { if (/_(GET|POST|PUT|DELETE)$/.test(coluna)) linha[coluna] = 'S'; });
	return filtrar ? Object.fromEntries(Object.entries(linha).filter(([coluna]) => colunas.has(coluna))) : linha;
}

/** Confere o corpo ({ prefixo, ip }); lança 422 com a lista de problemas. */
function validar(corpo) {
	const prefixo = String((corpo && corpo.prefixo) || '').trim();
	const ip = String((corpo && corpo.ip) || '').trim();
	const erros = [];
	if (!/^[A-Za-z][A-Za-z0-9_]{1,39}$/.test(prefixo) || PROIBIDOS.includes(prefixo.toLowerCase())) {
		erros.push('Prefixo do banco inválido: letras, números e _, começando por letra.');
	}
	if (!ipValido(ip)) erros.push('IP do servidor de banco inválido.');
	if (erros.length) {
		const erro = new ErroImplantacao(erros.join(' '), 422);
		erro.erros = erros;
		throw erro;
	}
	return { prefixo, ip };
}

/** Grava o token novo na base do cliente e devolve { prefixo, ip, token }. */
async function gerar(corpo) {
	const { prefixo, ip } = validar(corpo);
	const servidor = servidores.servidorDestino(ip);
	const conexao = await servidores.conectar(servidor);
	try {
		const [tabelas] = await conexao.query(
			'SELECT 1 FROM information_schema.tables WHERE table_schema = ? AND table_name = ? LIMIT 1',
			[`${prefixo}_principal`, 'parametro_api_sax'],
		);
		if (!tabelas.length) {
			const erro = new ErroImplantacao(`O prefixo ${prefixo} não foi encontrado no servidor de banco ${ip} (banco ${prefixo}_principal com a tabela parametro_api_sax). Confira o IP do banco e o prefixo.`, 404);
			erro.codigo = 'prefixo_nao_encontrado';
			throw erro;
		}
		const tabela = `\`${prefixo}_principal\`.\`parametro_api_sax\``;
		const [colunas] = await conexao.query(`SHOW COLUMNS FROM ${tabela}`);
		const token = novoToken();
		await conexao.query(`INSERT INTO ${tabela} SET ?`, [linhaLiberada(token, new Set(colunas.map((c) => c.Field)))]);
		return { prefixo, ip, token };
	} finally {
		await conexao.end().catch(() => {});
	}
}

module.exports = { gerar, linhaLiberada, validar, novoToken, DESCRICAO };
