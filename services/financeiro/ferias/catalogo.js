const bancoEmpresa = require('../../../utils/banco_empresa');

/*
 * Expressões SQL, filtro avançado e colunas da grid do controle de férias: financeiro.folha_ferias "F" com o
 * colaborador "V" (publico.cad_vend) e o departamento "D" (principal.departamento). Mantenha CAMPOS e COLUNAS
 * alinhados. Itens com `rh: true` (remuneração) só aparecem para quem vê os dados de RH (1011.01).
 */

const FIN = () => bancoEmpresa.banco('financeiro');
const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');

const data = (coluna) => `IF(${coluna} > '1900-01-01', ${coluna}, NULL)`;
const sn = (condicao) => `IF(${condicao}, 'S', 'N')`;
const dias = (inicio, fim) => `IF(${inicio} > '1900-01-01' AND ${fim} >= ${inicio}, DATEDIFF(${fim}, ${inicio}) + 1, 0)`;

const DIAS_ABONO = dias('F.DATA_ABONO_INICIAL', 'F.DATA_ABONO_FINAL');
const COM_GOZO = "F.DATA_FERIAS_INICIAL > '1900-01-01'";
const DIAS_ATRASO = "IF(F.SITUACAO_FERIAS <> 'T' AND F.DATA_LIMITE > '1900-01-01' AND F.DATA_LIMITE < CURRENT_DATE(), DATEDIFF(CURRENT_DATE(), F.DATA_LIMITE), 0)";
const VENCIDO = `(${DIAS_ATRASO} > 0)`;
/** Colaborador ativo e não desligado (o filtro fixo da consulta do desktop). */
const ATIVO = "V.ATIVO = 'S' AND (V.DATA_DEMISSAO IS NULL OR V.DATA_DEMISSAO <= '1900-01-01')";

const FROM = () => `FROM ${FIN()}.folha_ferias F
	JOIN ${PUB()}.cad_vend V ON V.CODIGO = F.ID_COLABORADOR
	LEFT JOIN ${PRI()}.departamento D ON D.ID = V.DEPARTAMENTO_ID AND V.DEPARTAMENTO_ID > 0`;

/** Campos do filtro avançado. */
function campos() {
	return {
		codigo: { rotulo: 'Código do lançamento', grupo: 'Férias', tipo: 'numero', sql: 'F.ID' },
		colaborador: { rotulo: 'Colaborador (código)', grupo: 'Colaborador', tipo: 'numero', sql: 'F.ID_COLABORADOR' },
		colaborador_nome: { rotulo: 'Nome do colaborador', grupo: 'Colaborador', tipo: 'texto', sql: 'V.NOME' },
		funcao: { rotulo: 'Função', grupo: 'Colaborador', tipo: 'texto', sql: 'V.FUNCAO' },
		departamento: { rotulo: 'Departamento', grupo: 'Colaborador', tipo: 'texto', sql: 'D.DESCRICAO' },
		contratacao: { rotulo: 'Data de contratação', grupo: 'Colaborador', tipo: 'data', sql: data('V.DATA_CONTRAT') },
		remuneracao: { rotulo: 'Remuneração', grupo: 'Colaborador', tipo: 'numero', unidade: 'R$', sql: 'V.REMUNERACAO1', rh: true },
		aquisicao_inicial: { rotulo: 'Início do período aquisitivo', grupo: 'Período aquisitivo', tipo: 'data', sql: data('F.DATA_AQUISICAO_INICIAL') },
		aquisicao_final: { rotulo: 'Fim do período aquisitivo', grupo: 'Período aquisitivo', tipo: 'data', sql: data('F.DATA_AQUISICAO_FINAL') },
		limite: { rotulo: 'Data limite para as férias', grupo: 'Período aquisitivo', tipo: 'data', sql: data('F.DATA_LIMITE') },
		dias_atraso: { rotulo: 'Dias vencidos', grupo: 'Período aquisitivo', tipo: 'numero', sql: DIAS_ATRASO, ajuda: 'Dias desde a data limite, enquanto o período não está com as férias completas (Total).' },
		vencido: { rotulo: 'Vencido', grupo: 'Período aquisitivo', tipo: 'sn', sql: sn(VENCIDO), ajuda: 'Data limite já passou e o período não está Total.' },
		ferias_inicial: { rotulo: 'Início do gozo', grupo: 'Gozo e abono', tipo: 'data', sql: data('F.DATA_FERIAS_INICIAL') },
		ferias_final: { rotulo: 'Fim do gozo', grupo: 'Gozo e abono', tipo: 'data', sql: data('F.DATA_FERIAS_FINAL') },
		dias_ferias: { rotulo: 'Dias de gozo', grupo: 'Gozo e abono', tipo: 'numero', sql: 'F.DIAS_FERIAS' },
		com_gozo: { rotulo: 'Gozo marcado', grupo: 'Gozo e abono', tipo: 'sn', sql: sn(COM_GOZO) },
		abono_inicial: { rotulo: 'Início do abono pecuniário', grupo: 'Gozo e abono', tipo: 'data', sql: data('F.DATA_ABONO_INICIAL') },
		dias_abono: { rotulo: 'Dias de abono pecuniário', grupo: 'Gozo e abono', tipo: 'numero', sql: DIAS_ABONO },
		total: { rotulo: 'Situação Total (30 dias)', grupo: 'Férias', tipo: 'sn', sql: sn("F.SITUACAO_FERIAS = 'T'") },
		parcial: { rotulo: 'Situação Parcial', grupo: 'Férias', tipo: 'sn', sql: sn("F.SITUACAO_FERIAS = 'P'") },
	};
}

/*
 * Colunas da grid: as padrão reproduzem a grid do desktop (código, colaborador, função, departamento, período
 * aquisitivo, data limite, dias vencidos, gozo, dias, situação e contratação). Tipos próprios (desenhados no
 * front): colaborador (nome com o código), situacao (selo) e atraso (dias vencidos em destaque).
 */
function colunas() {
	return {
		codigo: { rotulo: 'Cód.', grupo: 'Férias', tipo: 'numero', padrao: true, dado: 'codigo', ordem: 'codigo' },
		colaborador: { rotulo: 'Colaborador', grupo: 'Colaborador', tipo: 'colaborador', padrao: true, fixa: true, dado: 'colaborador_nome', ordem: 'colaborador' },
		funcao: { rotulo: 'Função', grupo: 'Colaborador', tipo: 'texto', padrao: true, dado: 'funcao', ordem: 'funcao' },
		departamento: { rotulo: 'Departamento', grupo: 'Colaborador', tipo: 'texto', padrao: true, dado: 'departamento', ordem: 'departamento' },
		aquisicao_inicial: { rotulo: 'Aquisição inicial', grupo: 'Período aquisitivo', tipo: 'data', padrao: true, dado: 'aquisicao_inicial', ordem: 'aquisicao_inicial' },
		aquisicao_final: { rotulo: 'Aquisição final', grupo: 'Período aquisitivo', tipo: 'data', padrao: true, dado: 'aquisicao_final', ordem: 'aquisicao_final' },
		limite: { rotulo: 'Data limite', grupo: 'Período aquisitivo', tipo: 'data', padrao: true, dado: 'data_limite', ordem: 'limite' },
		dias_atraso: { rotulo: 'Dias vencido', grupo: 'Período aquisitivo', tipo: 'atraso', padrao: true, dado: 'dias_atraso', ordem: 'dias_atraso' },
		ferias_inicial: { rotulo: 'Gozo inicial', grupo: 'Gozo e abono', tipo: 'data', padrao: true, dado: 'ferias_inicial', ordem: 'ferias_inicial' },
		ferias_final: { rotulo: 'Gozo final', grupo: 'Gozo e abono', tipo: 'data', padrao: true, dado: 'ferias_final', ordem: 'ferias_final' },
		dias_ferias: { rotulo: 'Dias', grupo: 'Gozo e abono', tipo: 'numero', padrao: true, dado: 'dias_ferias', ordem: 'dias_ferias' },
		situacao: { rotulo: 'Situação', grupo: 'Férias', tipo: 'situacao', padrao: true, dado: 'situacao', ordem: 'situacao' },
		contratacao: { rotulo: 'Contratação', grupo: 'Colaborador', tipo: 'data', padrao: true, dado: 'contratacao', ordem: 'contratacao' },

		abono_inicial: { rotulo: 'Abono inicial', grupo: 'Gozo e abono', tipo: 'data', dado: 'abono_inicial', ordem: 'abono_inicial' },
		abono_final: { rotulo: 'Abono final', grupo: 'Gozo e abono', tipo: 'data', dado: 'abono_final' },
		dias_abono: { rotulo: 'Dias de abono', grupo: 'Gozo e abono', tipo: 'numero', dado: 'dias_abono' },
		ult_ferias: { rotulo: 'Últimas férias (cadastro)', grupo: 'Colaborador', tipo: 'texto', dado: 'ult_ferias_texto' },
		remuneracao: { rotulo: 'Remuneração', grupo: 'Colaborador', tipo: 'moeda', sql: 'V.REMUNERACAO1', rh: true },
	};
}

const ORDENACOES = {
	codigo: 'F.ID', colaborador: 'V.NOME', funcao: 'V.FUNCAO', departamento: 'D.DESCRICAO',
	aquisicao_inicial: 'F.DATA_AQUISICAO_INICIAL', aquisicao_final: 'F.DATA_AQUISICAO_FINAL', limite: 'F.DATA_LIMITE',
	dias_atraso: DIAS_ATRASO, ferias_inicial: 'F.DATA_FERIAS_INICIAL', ferias_final: 'F.DATA_FERIAS_FINAL', dias_ferias: 'F.DIAS_FERIAS',
	situacao: 'F.SITUACAO_FERIAS', contratacao: 'V.DATA_CONTRAT', abono_inicial: 'F.DATA_ABONO_INICIAL',
};

const ATALHOS = [
	{ nome: 'Períodos vencidos', definicao: { op: 'E', itens: [{ campo: 'vencido', operador: 'sim' }] } },
	{ nome: 'Sem gozo marcado', definicao: { op: 'E', itens: [{ campo: 'com_gozo', operador: 'nao' }] } },
	{ nome: 'Com abono pecuniário', definicao: { op: 'E', itens: [{ campo: 'dias_abono', operador: 'maior', valor: 0 }] } },
];

/** Filtro dos itens do catálogo: os de RH só para quem vê os dados de RH do colaborador. */
const permitidoPara = (verRh) => (chave, item) => verRh || !(item && item.rh);

module.exports = { FIN, PRI, PUB, data, DIAS_ABONO, DIAS_ATRASO, VENCIDO, ATIVO, FROM, campos, colunas, ORDENACOES, ATALHOS, permitidoPara };
