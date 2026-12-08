const { catalogoPublico } = require('../../utils/filtro_avancado');

/*
 * Filtro avançado e colunas da grid de Financeiro > Gestão de pessoal > Sistemas de folha
 * (services/financeiro/sistema_folha.js, SQL sobre sistema_folha com o apelido "s").
 * Mantenha CAMPOS e COLUNAS alinhados ao incluir campos no cadastro.
 * { itens: false } quando o banco não tem itens_planilhaholerit (as contagens viram 0).
 */

/*
 * Layouts da importação da planilha de holerites do desktop (PlanilhaVencDesc.pas): o layout é escolhido pela
 * descrição do sistema em maiúsculas (UpperCase do Delphi, só letras sem acento). BINARY evita que a collation
 * do banco ache "DOMÍNIO" igual a "DOMINIO", o que o desktop não faz.
 */
const LAYOUTS = { DOMINIO: 'Domínio', PHOLHA: 'Pholha', QUESTOR: 'Questor' };
const SEM_LAYOUT = 'nenhum';
const LAYOUT = `CASE BINARY UPPER(TRIM(s.DESCRICAO)) ${Object.keys(LAYOUTS).map((k) => `WHEN '${k}' THEN '${k.toLowerCase()}'`).join(' ')} ELSE '${SEM_LAYOUT}' END`;

// Vencimentos/descontos com código neste sistema (Cadastro Vencimentos/Descontos > Referências)
const VENCIMENTOS = ({ itens = true } = {}) => (itens
	? '(SELECT COUNT(DISTINCT i.VENC_DESC_ID) FROM itens_planilhaholerit i WHERE i.SISTEMA_FOLHA_ID = s.ID)'
	: '0');

/** Campos do filtro avançado. */
function campos(estrutura = {}) {
	return {
		descricao: { rotulo: 'Descrição', grupo: 'Sistema', tipo: 'texto', sql: "IFNULL(s.DESCRICAO, '')" },
		codigo: { rotulo: 'Código', grupo: 'Sistema', tipo: 'numero', sql: 's.ID' },
		layout: { rotulo: 'Layout de importação', grupo: 'Sistema', tipo: 'lista', valorTexto: true, sql: LAYOUT },
		vencimentos: { rotulo: 'Vencimentos/descontos com código no sistema', grupo: 'Uso', tipo: 'numero', sql: VENCIMENTOS(estrutura) },
	};
}

/* Colunas da grid. Tipos próprios da tela (desenhados no front): codigo, sistema, layout e contagem. */
function colunas(estrutura = {}) {
	return {
		codigo: { rotulo: 'Cód.', grupo: 'Sistema', tipo: 'codigo', padrao: true, dado: 'codigo', ordem: 'codigo' },
		descricao: { rotulo: 'Sistema', grupo: 'Sistema', tipo: 'sistema', fixa: true, padrao: true, dado: 'descricao', ordem: 'descricao' },
		layout: { rotulo: 'Layout de importação', grupo: 'Sistema', tipo: 'layout', padrao: true, dado: 'layout', ordem: 'layout' },
		vencimentos: { rotulo: 'Vencimentos/descontos', grupo: 'Uso', tipo: 'contagem', padrao: true, sql: VENCIMENTOS(estrutura) },
	};
}

const OPCOES_LAYOUT = [...Object.entries(LAYOUTS).map(([k, texto]) => ({ valor: k.toLowerCase(), texto })), { valor: SEM_LAYOUT, texto: 'Sem layout' }];

// Filtros prontos
const ATALHOS = [
	{ nome: 'Sem layout de importação', definicao: { op: 'E', itens: [{ campo: 'layout', operador: 'em', valor: [SEM_LAYOUT] }] } },
	{ nome: 'Usados nos vencimentos/descontos', definicao: { op: 'E', itens: [{ campo: 'vencimentos', operador: 'maior', valor: 0 }] } },
	{ nome: 'Nunca usados', definicao: { op: 'E', itens: [{ campo: 'vencimentos', operador: 'igual', valor: 0 }] } },
];

/** Todos os campos valem para quem consulta a tela. */
async function permitido() {
	return () => true;
}

/** GET /sistema_folha/filtros — campos, operadores, opções do layout e filtros prontos. */
async function catalogo(req, res) {
	try {
		const lista = catalogoPublico(campos(), await permitido(req))
			.map((c) => (c.campo === 'layout' ? { ...c, opcoes: OPCOES_LAYOUT } : c));
		res.json({ campos: lista, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de sistemas de folha:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo, LAYOUTS, LAYOUT, SEM_LAYOUT };
