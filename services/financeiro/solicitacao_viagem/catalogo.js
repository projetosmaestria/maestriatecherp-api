const bancoEmpresa = require('../../../utils/banco_empresa');

/*
 * Expressões SQL, filtro avançado e colunas da grid da Solicitação de viagem: financeiro.cad_solicitacao_viagem "S"
 * com a empresa "E", o solicitante "V", quem cadastrou "C" e quem alterou "A" (publico.cad_vend), o veículo "VE"
 * (com marca e modelo), o plano financeiro "P" e o centro de custo "CC". Mantenha CAMPOS e COLUNAS alinhados.
 * No desktop, CENTRO_CUSTO guarda o plano financeiro e LIG_ID_CENTROCUSTO o centro de custo.
 */

const FIN = () => bancoEmpresa.banco('financeiro');
const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');

const data = (coluna) => `IF(${coluna} > '1900-01-01', ${coluna}, NULL)`;
const sn = (condicao) => `IF(${condicao}, 'S', 'N')`;
const DIAS = "IF(S.DATA_SAIDA > '1900-01-01' AND S.DATA_RETORNO >= S.DATA_SAIDA, DATEDIFF(S.DATA_RETORNO, S.DATA_SAIDA) + 1, 0)";
const VEICULO = "TRIM(CONCAT_WS(' - ', NULLIF(TRIM(VE.PLACA), ''), NULLIF(TRIM(CONCAT_WS(' / ', NULLIF(TRIM(MA.DESCRICAO), ''), NULLIF(TRIM(MO.DESCRICAO), ''))), '')))";
const EMPRESA = "TRIM(COALESCE(NULLIF(TRIM(E.NOME_FANTASIA), ''), E.RAZAO_SOCIAL))";

const FROM = () => `FROM ${FIN()}.cad_solicitacao_viagem S
	LEFT JOIN ${PRI()}.empresas E ON E.FILIAL = S.FILIAL_ID
	LEFT JOIN ${PUB()}.cad_vend V ON V.CODIGO = S.VENDEDOR_ID
	LEFT JOIN ${PUB()}.cad_vend C ON C.CODIGO = S.CADASTRO_SOLICITANTE_ID AND S.CADASTRO_SOLICITANTE_ID > 0
	LEFT JOIN ${PUB()}.cad_vend A ON A.CODIGO = S.ALTERACAO_SOLICITANTE_ID AND S.ALTERACAO_SOLICITANTE_ID > 0
	LEFT JOIN ${PUB()}.cad_veic VE ON VE.CODIGO = S.VEICULO_ID AND S.VEICULO_ID > 0
	LEFT JOIN ${PUB()}.cad_marc MA ON MA.CODIGO = VE.MARCA
	LEFT JOIN ${PUB()}.cad_mode MO ON MO.CODIGO = VE.MODELO
	LEFT JOIN ${PRI()}.plano_financeiro P ON P.CODIGO = S.CENTRO_CUSTO AND S.CENTRO_CUSTO > 0
	LEFT JOIN ${PRI()}.centro_custo CC ON CC.CODIGO = S.LIG_ID_CENTROCUSTO AND S.LIG_ID_CENTROCUSTO > 0`;

/** Campos do filtro avançado. */
function campos() {
	return {
		codigo: { rotulo: 'Código da solicitação', grupo: 'Solicitação', tipo: 'numero', sql: 'S.ID' },
		cadastro: { rotulo: 'Data da solicitação', grupo: 'Solicitação', tipo: 'data', sql: data('S.DATA_CADASTRO') },
		alteracao: { rotulo: 'Data da última alteração', grupo: 'Solicitação', tipo: 'data', sql: data('S.DATA_ALTERACAO') },
		empresa: { rotulo: 'Empresa (código)', grupo: 'Solicitação', tipo: 'numero', sql: 'S.FILIAL_ID' },
		solicitante: { rotulo: 'Solicitante (código)', grupo: 'Solicitante', tipo: 'numero', sql: 'S.VENDEDOR_ID' },
		solicitante_nome: { rotulo: 'Nome do solicitante', grupo: 'Solicitante', tipo: 'texto', sql: 'V.NOME' },
		cadastrado_por: { rotulo: 'Cadastrada por', grupo: 'Solicitante', tipo: 'texto', sql: 'C.NOME' },
		alterado_por: { rotulo: 'Alterada/analisada por', grupo: 'Solicitante', tipo: 'texto', sql: 'A.NOME' },
		destino: { rotulo: 'Destino', grupo: 'Viagem', tipo: 'texto', sql: 'S.DESTINO' },
		saida: { rotulo: 'Data de saída', grupo: 'Viagem', tipo: 'data', sql: data('S.DATA_SAIDA') },
		retorno: { rotulo: 'Data de retorno', grupo: 'Viagem', tipo: 'data', sql: data('S.DATA_RETORNO') },
		dias: { rotulo: 'Dias de viagem', grupo: 'Viagem', tipo: 'numero', sql: DIAS },
		valor: { rotulo: 'Valor das despesas', grupo: 'Valores', tipo: 'numero', unidade: 'R$', sql: 'S.VALOR_ADIANTAMENTO' },
		adiantamento: { rotulo: 'Solicita adiantamento', grupo: 'Valores', tipo: 'sn', sql: "S.SOLICITA_ADIANTAMENTO" },
		pagamento: { rotulo: 'Pagamento gerado (código)', grupo: 'Valores', tipo: 'numero', sql: 'IFNULL(S.CONTAS_PAGAR_ID, 0)' },
		veiculo: { rotulo: 'Solicita veículo', grupo: 'Veículo', tipo: 'sn', sql: 'S.SOLICITA_VEICULO' },
		veiculo_placa: { rotulo: 'Placa do veículo', grupo: 'Veículo', tipo: 'texto', sql: 'VE.PLACA' },
		plano: { rotulo: 'Plano financeiro', grupo: 'Valores', tipo: 'texto', sql: 'P.NOME' },
		centro: { rotulo: 'Centro de custo', grupo: 'Valores', tipo: 'texto', sql: 'CC.NOME' },
		observacao: { rotulo: 'Observações', grupo: 'Solicitação', tipo: 'texto', sql: 'S.OBSERVACAO' },
		motivo: { rotulo: 'Motivo da rejeição', grupo: 'Solicitação', tipo: 'texto', sql: 'S.MOTIVO_REJEICAO' },
		despesa: {
			rotulo: 'Tem a despesa (descrição)', grupo: 'Despesas', tipo: 'texto',
			sql: `(SELECT GROUP_CONCAT(DV.DESCRICAO SEPARATOR ' | ') FROM ${FIN()}.item_solicitacao_viagem I JOIN ${FIN()}.despesas_viagem DV ON DV.ID = I.DESPESAS_VIAGEM_ID WHERE I.SOLICITACAO_VIAGEM_ID = S.ID)`,
		},
	};
}

/*
 * Colunas da grid: as padrão são as da grid do desktop (código, solicitante, destino, saída, retorno, adiantamento,
 * veículo, status e contas a pagar), mais o valor; data da solicitação e empresa ficam entre as opcionais (estão na
 * prévia), para a grid caber sem esconder colunas. Tipos próprios (desenhados no front):
 * solicitante (nome com o código), periodo (data e hora), status (selo) e pagamento (link para o título).
 */
function colunas() {
	return {
		codigo: { rotulo: 'Cód.', grupo: 'Solicitação', tipo: 'numero', padrao: true, dado: 'codigo', ordem: 'codigo' },
		cadastro: { rotulo: 'Data da solicit.', grupo: 'Solicitação', tipo: 'data', dado: 'cadastro', ordem: 'cadastro' },
		empresa: { rotulo: 'Empresa', grupo: 'Solicitação', tipo: 'texto', dado: 'empresa_nome', ordem: 'empresa' },
		solicitante: { rotulo: 'Solicitante', grupo: 'Solicitante', tipo: 'solicitante', padrao: true, fixa: true, dado: 'colaborador_nome', ordem: 'solicitante' },
		destino: { rotulo: 'Destino', grupo: 'Viagem', tipo: 'texto', padrao: true, dado: 'destino', ordem: 'destino' },
		saida: { rotulo: 'Saída', grupo: 'Viagem', tipo: 'periodo', padrao: true, dado: 'data_saida', ordem: 'saida' },
		retorno: { rotulo: 'Retorno', grupo: 'Viagem', tipo: 'periodo', padrao: true, dado: 'data_retorno', ordem: 'retorno' },
		valor: { rotulo: 'Valor', grupo: 'Valores', tipo: 'moeda', padrao: true, dado: 'valor_total', ordem: 'valor' },
		adiantamento: { rotulo: 'Adiantamento', grupo: 'Valores', tipo: 'sn', padrao: true, dado: 'solicita_adiantamento', ordem: 'adiantamento' },
		veiculo: { rotulo: 'Veículo', grupo: 'Veículo', tipo: 'sn', padrao: true, dado: 'solicita_veiculo', ordem: 'veiculo' },
		status: { rotulo: 'Situação', grupo: 'Solicitação', tipo: 'status', padrao: true, dado: 'status', ordem: 'status' },
		pagamento: { rotulo: 'Contas a pagar', grupo: 'Valores', tipo: 'pagamento', padrao: true, dado: 'pagamento', ordem: 'pagamento' },

		dias: { rotulo: 'Dias', grupo: 'Viagem', tipo: 'numero', dado: 'dias', ordem: 'dias' },
		veiculo_descricao: { rotulo: 'Veículo (placa e modelo)', grupo: 'Veículo', tipo: 'texto', dado: 'veiculo_descricao' },
		plano: { rotulo: 'Plano financeiro', grupo: 'Valores', tipo: 'texto', dado: 'plano_nome' },
		centro: { rotulo: 'Centro de custo', grupo: 'Valores', tipo: 'texto', dado: 'centro_nome' },
		cadastrado_por: { rotulo: 'Cadastrada por', grupo: 'Solicitante', tipo: 'texto', dado: 'cadastrado_por_nome' },
		alterado_por: { rotulo: 'Alterada/analisada por', grupo: 'Solicitante', tipo: 'texto', dado: 'alterado_por_nome' },
		alteracao: { rotulo: 'Última alteração', grupo: 'Solicitação', tipo: 'data', dado: 'alteracao', ordem: 'alteracao' },
		observacao: { rotulo: 'Observações', grupo: 'Solicitação', tipo: 'texto', dado: 'observacao' },
		motivo: { rotulo: 'Motivo da rejeição', grupo: 'Solicitação', tipo: 'texto', dado: 'motivo_rejeicao' },
	};
}

const ORDENACOES = {
	codigo: 'S.ID', cadastro: 'S.DATA_CADASTRO', empresa: 'S.FILIAL_ID', solicitante: 'V.NOME', destino: 'S.DESTINO',
	saida: 'S.DATA_SAIDA', retorno: 'S.DATA_RETORNO', valor: 'S.VALOR_ADIANTAMENTO', adiantamento: 'S.SOLICITA_ADIANTAMENTO',
	veiculo: 'S.SOLICITA_VEICULO', status: 'S.STATUS', pagamento: 'S.CONTAS_PAGAR_ID', dias: DIAS, alteracao: 'S.DATA_ALTERACAO',
};

const ATALHOS = [
	{ nome: 'Com adiantamento', definicao: { op: 'E', itens: [{ campo: 'adiantamento', operador: 'sim' }] } },
	{ nome: 'Com veículo', definicao: { op: 'E', itens: [{ campo: 'veiculo', operador: 'sim' }] } },
	{ nome: 'Viagens de mais de 3 dias', definicao: { op: 'E', itens: [{ campo: 'dias', operador: 'maior', valor: 3 }] } },
];

module.exports = { FIN, PRI, PUB, data, sn, DIAS, VEICULO, EMPRESA, FROM, campos, colunas, ORDENACOES, ATALHOS };
