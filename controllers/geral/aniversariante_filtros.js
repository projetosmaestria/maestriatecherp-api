const { QueryTypes } = require('sequelize');
const publico = require('../../databases/sq_publico');
const { catalogoPublico } = require('../../utils/filtro_avancado');
const bancoEmpresa = require('../../utils/banco_empresa');
const helper = require('../../utils/helper.util');
const filiais = require('../../utils/filiais_usuario');

/*
 * Filtro avançado e colunas da grid de Clientes > Aniversariantes (controllers/geral/aniversariante.js).
 * A consulta junta, numa UNION (apelido "a"), o próprio cliente (cad_clie.DATA_NASC, que na pessoa jurídica é a
 * fundação), os contatos ativos (cli_cont) e os sócios (cli_socios); "c" é o cliente (cad_clie) e "v" o vendedor.
 * Data válida = posterior a 1900-01-01 (o Delphi grava 1899-12-30 para "sem data" e a web também, nos contatos).
 * Mantenha CAMPOS e COLUNAS alinhados ao incluir campos.
 */

const PRINCIPAL = () => bancoEmpresa.banco('principal');
const consultar = (sql, replacements) => publico.query(sql, { replacements, type: QueryTypes.SELECT });
const hojeSP = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });

const ORIGENS = { C: 'Cliente', T: 'Contato', S: 'Sócio' };
const PESSOAS = { F: 'Física', J: 'Jurídica' };
const MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
const UFS = ['AC', 'AL', 'AM', 'AP', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MG', 'MS', 'MT', 'PA', 'PB', 'PE', 'PI', 'PR', 'RJ', 'RN', 'RO', 'RR', 'RS', 'SC', 'SE', 'SP', 'TO', 'EX'];
const digitos = (coluna) => `REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(${coluna}, '(', ''), ')', ''), '-', ''), ' ', ''), '.', '')`;
const dataSql = (expr) => `IF(${expr} > '1900-01-01', DATE_FORMAT(${expr}, '%Y-%m-%d'), NULL)`;

/*
 * Condições que dependem do usuário: empresas liberadas (orçamentos e notas só das filiais dele) e se ele vê a
 * última compra de clientes de outros vendedores (477.02, como na prévia do cliente).
 */
async function contexto(req) {
	if (!req) return { filialOrca: '', filialNf: '', verUltimaCompra: true, userId: 0 };
	const vendedor = String(req.tipo || '').trim().toUpperCase() === 'V';
	const veOutros = await veOutrosVendedores(req);
	const verUltimaCompra = !vendedor || req.supervisor === 'S' || !veOutros || await helper.verificarPermissao('477.02', req.userId);
	return {
		filialOrca: await filiais.condicao(req, 'o.FILIAL'),
		filialNf: await filiais.condicao(req, 'nf.FILIAL'),
		verUltimaCompra,
		userId: Number(req.userId) || 0,
	};
}

/** 070.02 (Alterar vendedor) ou 001.18 (Ver clientes de outros vendedores); supervisor e acesso restrito veem todos. */
async function veOutrosVendedores(req) {
	if (req._aniverOutros !== undefined) return req._aniverOutros;
	req._aniverOutros = req.supervisor === 'S' || req.restrito
		|| await helper.verificarPermissao('070.02', req.userId) || await helper.verificarPermissao('001.18', req.userId);
	return req._aniverOutros;
}

/** Campos do filtro avançado. `ctx` vem de contexto(req) (sem ele, a forma usada só para validar filtros salvos). */
function campos(ctx = { filialOrca: '', filialNf: '' }) {
	const hoje = hojeSP();
	return {
		// Aniversário
		origem: { rotulo: 'Origem', grupo: 'Aniversário', tipo: 'lista', valorTexto: true, sql: 'a.origem' },
		nome: { rotulo: 'Nome do aniversariante', grupo: 'Aniversário', tipo: 'texto', sql: 'a.nome' },
		mes: { rotulo: 'Mês do aniversário', grupo: 'Aniversário', tipo: 'lista', sql: 'MONTH(a.data_nasc)' },
		dia: { rotulo: 'Dia do aniversário', grupo: 'Aniversário', tipo: 'numero', sql: 'DAY(a.data_nasc)' },
		idade: { rotulo: 'Idade (anos completos)', grupo: 'Aniversário', tipo: 'numero', ajuda: 'Na pessoa jurídica, anos desde a fundação.', sql: `TIMESTAMPDIFF(YEAR, a.data_nasc, '${hoje}')` },
		data_nasc: { rotulo: 'Data de nascimento / fundação', grupo: 'Aniversário', tipo: 'data', sql: 'a.data_nasc' },
		celular: { rotulo: 'Celular do aniversariante', grupo: 'Aniversário', tipo: 'texto', normalizar: 'digitos', sql: digitos('a.celular') },
		email: { rotulo: 'E-mail do aniversariante', grupo: 'Aniversário', tipo: 'texto', sql: 'a.email' },
		setor: { rotulo: 'Setor do contato', grupo: 'Aniversário', tipo: 'texto', sql: "IF(a.origem = 'T', a.detalhe, '')" },

		// Cliente
		cliente: { rotulo: 'Código do cliente', grupo: 'Cliente', tipo: 'numero', sql: 'c.CODIGO' },
		cliente_nome: { rotulo: 'Razão social / nome do cliente', grupo: 'Cliente', tipo: 'texto', sql: 'c.NOME' },
		cliente_apelido: { rotulo: 'Nome fantasia / apelido do cliente', grupo: 'Cliente', tipo: 'texto', sql: 'c.APELIDO' },
		tipo: { rotulo: 'Pessoa do cliente', grupo: 'Cliente', tipo: 'lista', valorTexto: true, sql: 'c.FIS_JUR' },
		ativo: { rotulo: 'Cliente ativo', grupo: 'Cliente', tipo: 'sn', sql: 'c.ATIVO' },
		bloqueado: { rotulo: 'Cliente bloqueado', grupo: 'Cliente', tipo: 'sn', sql: "IF(c.BLOQUEADO = 'S', 'S', 'N')" },
		cidade: { rotulo: 'Cidade', grupo: 'Cliente', tipo: 'texto', sql: 'c.CIDADE' },
		estado: { rotulo: 'UF', grupo: 'Cliente', tipo: 'lista', valorTexto: true, sql: 'c.ESTADO' },
		bairro: { rotulo: 'Bairro', grupo: 'Cliente', tipo: 'texto', sql: 'c.BAIRRO' },
		vendedor: { rotulo: 'Vendedor', grupo: 'Cliente', tipo: 'lista', sql: 'c.VENDEDOR', semValor: '(c.VENDEDOR = 0)' },
		rede_grupo: { rotulo: 'Rede/grupo', grupo: 'Cliente', tipo: 'lista', sql: 'c.REDE_GRUPO', semValor: '(c.REDE_GRUPO = 0)' },
		data_cadastro: { rotulo: 'Data de cadastro do cliente', grupo: 'Cliente', tipo: 'data', sql: 'c.DATA_CADASTRO' },

		// Compras (a nota e o orçamento seguem as empresas liberadas para o usuário)
		ultima_compra: { rotulo: 'Última compra', grupo: 'Compras', tipo: 'data', sql: 'c.ULTIMA_COMPRA', ajuda: 'Data gravada no cadastro do cliente a cada faturamento.' },
		get ultima_nota() {
			return {
				rotulo: 'Última nota fiscal emitida', grupo: 'Compras', tipo: 'data', ajuda: 'Só as notas das empresas liberadas para você; "antes de" e "sem data" mostram quem não comprou depois de uma data.',
				sql: `(SELECT MAX(nf.DATA_EMISSAO) FROM ${PRINCIPAL()}.cad_nf nf WHERE nf.CLI_FOR = 'C' AND nf.CODIGO_CLI_FOR = c.CODIGO AND nf.CANCELADA <> 'S'${ctx.filialNf || ''})`,
			};
		},
		get orcamento_status() {
			const existe = (filtro) => `EXISTS (SELECT 1 FROM ${PRINCIPAL()}.cad_orca o WHERE o.CLIENTE = c.CODIGO${filtro}${ctx.filialOrca || ''})`;
			return {
				rotulo: 'Tem orçamento no status', grupo: 'Compras', tipo: 'lista', sql: 'c.CODIGO',
				ajuda: 'Substitui o "Verificar contratos" do desktop. Só os orçamentos das empresas liberadas para você.',
				emLista: (valores) => existe(` AND o.STATUS IN (${valores})`),
				semValor: `NOT ${existe('')}`,
			};
		},
	};
}

/*
 * Colunas da grid. Tipos próprios da tela (desenhados no front e na exportação): aniversario, pessoa, origem,
 * idade, cidade e ultima_compra ("-" = sem permissão 477.02).
 */
function colunas(ctx = { verUltimaCompra: true, userId: 0 }) {
	const ultima = dataSql('c.ULTIMA_COMPRA');
	return {
		aniversario: { rotulo: 'Aniversário', grupo: 'Aniversário', tipo: 'aniversario', fixa: true, padrao: true, dado: 'dia_mes', ordem: 'aniversario' },
		pessoa: { rotulo: 'Nome', grupo: 'Aniversário', tipo: 'pessoa', fixa: true, padrao: true, dado: 'nome', ordem: 'nome' },
		origem: { rotulo: 'Origem', grupo: 'Aniversário', tipo: 'origem', padrao: true, dado: 'origem', ordem: 'origem' },
		idade: { rotulo: 'Idade', grupo: 'Aniversário', tipo: 'idade', padrao: true, dado: 'idade', ordem: 'idade' },
		celular: { rotulo: 'Celular', grupo: 'Contato', tipo: 'telefone', padrao: true, dado: 'celular', ordem: false },
		telefone: { rotulo: 'Telefone', grupo: 'Contato', tipo: 'telefone', padrao: true, dado: 'telefone', ordem: false },
		cidade: { rotulo: 'Cidade/UF', grupo: 'Cliente', tipo: 'cidade', padrao: true, dado: 'cidade', ordem: 'cidade' },
		vendedor: { rotulo: 'Vendedor', grupo: 'Cliente', tipo: 'texto', padrao: true, dado: 'vendedor_nome', ordem: 'vendedor' },

		email: { rotulo: 'E-mail', grupo: 'Contato', tipo: 'texto', dado: 'email', ordem: false },
		data_nasc: { rotulo: 'Nascimento / fundação', grupo: 'Aniversário', tipo: 'data', dado: 'data_nasc', ordem: 'data_nasc' },
		cliente: { rotulo: 'Cód. cliente', grupo: 'Cliente', tipo: 'numero', dado: 'cliente_codigo', ordem: 'cliente' },
		tipo: { rotulo: 'Pessoa', grupo: 'Cliente', tipo: 'texto', sql: "IF(c.FIS_JUR = 'J', 'Jurídica', 'Física')" },
		rede_grupo: { rotulo: 'Rede/grupo', grupo: 'Cliente', tipo: 'texto', sql: '(SELECT TRIM(r.NOME) FROM redes_grupos r WHERE r.CODIGO = c.REDE_GRUPO AND c.REDE_GRUPO > 0)' },
		ultima_compra: {
			rotulo: 'Última compra', grupo: 'Compras', tipo: 'ultima_compra',
			// Sem a 477.02, a data de clientes de outros vendedores volta como "-" (a tela mostra o cadeado)
			sql: ctx.verUltimaCompra ? `COALESCE(${ultima}, '')` : `IF(c.VENDEDOR = ${Number(ctx.userId) || 0}, COALESCE(${ultima}, ''), '-')`,
		},
		situacao: { rotulo: 'Situação', grupo: 'Cliente', tipo: 'situacao', dado: 'ativo', ordem: 'ativo' },
		bloqueado: { rotulo: 'Bloqueado', grupo: 'Cliente', tipo: 'sn', dado: 'bloqueado', ordem: false },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Sem compra há mais de 180 dias', definicao: { op: 'E', itens: [{ campo: 'ultima_compra', operador: 'mais_de_dias', valor: 180 }] } },
	{ nome: 'Compraram nos últimos 90 dias', definicao: { op: 'E', itens: [{ campo: 'ultima_compra', operador: 'ultimos_dias', valor: 90 }] } },
	{ nome: 'Com celular', definicao: { op: 'E', itens: [{ campo: 'celular', operador: 'preenchido' }] } },
	{ nome: 'Sem e-mail', definicao: { op: 'E', itens: [{ campo: 'email', operador: 'vazio' }] } },
	{ nome: 'Clientes bloqueados', definicao: { op: 'E', itens: [{ campo: 'bloqueado', operador: 'sim' }] } },
];

/** Última compra só para quem a vê (477.02 para clientes de outros vendedores); os demais campos valem para todos. */
async function permitido(req) {
	if (!req) return () => true;
	const { verUltimaCompra } = await contexto(req);
	return (chave) => verUltimaCompra || chave !== 'ultima_compra';
}

const doMapa = (mapa) => Object.entries(mapa).map(([valor, texto]) => ({ valor, texto }));

/** GET /aniversariante/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		const [vendedores, redes, status] = await Promise.all([
			consultar(`SELECT CODIGO valor, IF(ATIVO = 'N', CONCAT(COALESCE(NULLIF(TRIM(APELIDO), ''), TRIM(NOME)), ' (inativo)'), COALESCE(NULLIF(TRIM(APELIDO), ''), TRIM(NOME))) texto
				FROM cad_vend WHERE COALESCE(NULLIF(TRIM(NOME), ''), TRIM(APELIDO)) <> '' ORDER BY ATIVO = 'N', 2`).catch(() => []),
			consultar(`SELECT CODIGO valor, IF(ATIVO = 'N', CONCAT(TRIM(NOME), ' (inativo)'), TRIM(NOME)) texto FROM redes_grupos WHERE TRIM(NOME) <> '' ORDER BY ATIVO = 'N', NOME`).catch(() => []),
			// Status com "Mostrar contrato" primeiro (eram os do "Verificar contratos" do desktop)
			consultar(`SELECT CODIGO valor, IF(MOSTRAR_CONTRATO = 'True', CONCAT(TRIM(DESCRICAO), ' (contrato)'), TRIM(DESCRICAO)) texto
				FROM cad_status WHERE TRIM(DESCRICAO) <> '' ORDER BY MOSTRAR_CONTRATO = 'True' DESC, DESCRICAO`).catch(() => []),
		]);
		const opcoes = {
			origem: doMapa(ORIGENS), tipo: doMapa(PESSOAS), estado: UFS.map((uf) => ({ valor: uf, texto: uf })),
			mes: MESES.map((texto, i) => ({ valor: i + 1, texto })),
			vendedor: vendedores, rede_grupo: redes, orcamento_status: status,
		};
		const lista = catalogoPublico(campos(), await permitido(req))
			.map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c))
			.filter((c) => c.tipo !== 'lista' || c.busca || (c.opcoes && c.opcoes.length));
		res.json({ campos: lista, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de aniversariantes:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo, contexto, veOutrosVendedores, ORIGENS, hojeSP };
