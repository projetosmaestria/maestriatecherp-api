const b = require('../../financeiro/baixa/banco');
const { SITUACOES, MOTIVOS } = require('./regras');

/*
 * Expressões SQL, filtro avançado e colunas da grid das planilhas de emplacamento. A listagem é SQL direto sobre
 * principal.tagliari_planilha (apelido "t"). Mantenha CAMPOS e COLUNAS alinhados.
 */

const TABELA = () => `${b.PRI()}.tagliari_planilha`;
const SITUACAO = 'COALESCE(t.situacao, 0)';
const SUBREGIAO = () => `(SELECT s.NOME FROM ${b.PUB()}.subregioes s WHERE s.CODIGO = t.subregiao_id)`;
const TELEFONES = "CONCAT_WS(' / ', NULLIF(TRIM(t.cel_1), ''), NULLIF(TRIM(t.cel_2), ''), NULLIF(TRIM(t.cel_3), ''), NULLIF(TRIM(t.tel_1), ''), NULLIF(TRIM(t.tel_2), ''), NULLIF(TRIM(t.tel_3), ''), NULLIF(TRIM(t.tel_4), ''), NULLIF(TRIM(t.tel_5), ''))";
const EMAILS = "CONCAT_WS(' / ', NULLIF(TRIM(t.email_1), ''), NULLIF(TRIM(t.email_2), ''))";

const campo = (rotulo, grupo, sql, tipo = 'texto', extra = {}) => ({ rotulo, grupo, tipo, sql, ...extra });

function campos() {
	return {
		mes: campo('Mês do emplacamento', 'Emplacamento', 't.mes_emplacamentos', 'data', { ajuda: 'Gravado como o primeiro dia do mês.' }),
		chassi: campo('Chassi', 'Veículo', 't.chassi'),
		placa: campo('Placa', 'Veículo', 't.placa'),
		produto: campo('Produto', 'Veículo', 't.produto'),
		familia: campo('Família', 'Veículo', 't.familia_produtos'),
		fabricante: campo('Fabricante', 'Veículo', 't.fabricante'),
		marca_modelo: campo('Marca/Modelo', 'Veículo', 't.marca_modelo'),
		tipo_veiculo: campo('Tipo de veículo', 'Veículo', 't.tipo_veiculo'),
		distribuidor: campo('Distribuidor', 'Veículo', 't.distribuidores'),
		quantidade: campo('Quantidade', 'Veículo', 't.quant', 'numero'),
		municipio: campo('Município do emplacamento', 'Emplacamento', 't.municipio'),
		uf: campo('UF do emplacamento', 'Emplacamento', 't.regiao_estado'),
		regiao: campo('Região', 'Emplacamento', 't.regiao'),
		codigo_municipio: campo('Código do município (IBGE)', 'Emplacamento', 't.codigo_municipio', 'numero'),
		proprietario: campo('Proprietário', 'Proprietário', 't.proprietario'),
		documento: campo('CPF/CNPJ', 'Proprietário', 't.documento', 'texto', { normalizar: 'documento' }),
		atividade: campo('Atividade econômica', 'Proprietário', 't.atividade_economica'),
		endereco: campo('Endereço', 'Proprietário', 't.endereco'),
		bairro: campo('Bairro', 'Proprietário', 't.bairro'),
		cidade: campo('Cidade', 'Proprietário', 't.cidade'),
		estado: campo('Estado', 'Proprietário', 't.estado'),
		cep: campo('CEP', 'Proprietário', 't.cep', 'texto', { normalizar: 'digitos' }),
		telefones: campo('Telefone', 'Proprietário', TELEFONES),
		emails: campo('E-mail', 'Proprietário', EMAILS),
		situacao: campo('Situação', 'Acompanhamento', SITUACAO, 'lista', { opcoes: Object.entries(SITUACOES).map(([valor, rotulo]) => ({ valor: Number(valor), rotulo })) }),
		motivo: campo('Motivo da venda perdida', 'Acompanhamento', 't.motivo_vendas_perdidas'),
		subregiao: campo('Sub-região', 'Acompanhamento', SUBREGIAO()),
		observacoes: campo('Observações', 'Acompanhamento', 't.observacoes'),
	};
}

/* Colunas da grid. Tipos próprios: veiculo, dono, local, situacao, mes. Produto e proprietário já vêm com o detalhe embaixo. */
function colunas() {
	const c = campos();
	const extra = (chave, tipo = 'texto') => ({ rotulo: c[chave].rotulo, grupo: c[chave].grupo, tipo, sql: c[chave].sql });
	return {
		mes: { rotulo: 'Mês', grupo: 'Emplacamento', tipo: 'mes', padrao: true, dado: 'mes', ordem: 'mes' },
		veiculo: { rotulo: 'Produto', grupo: 'Veículo', tipo: 'veiculo', padrao: true, fixa: true, dado: 'produto', ordem: 'produto' },
		placa: { rotulo: 'Placa', grupo: 'Veículo', tipo: 'texto', padrao: true, dado: 'placa', ordem: 'placa' },
		proprietario: { rotulo: 'Proprietário', grupo: 'Proprietário', tipo: 'dono', padrao: true, dado: 'proprietario', ordem: 'proprietario' },
		cidade: { rotulo: 'Cidade', grupo: 'Proprietário', tipo: 'local', padrao: true, dado: 'cidade', ordem: 'cidade' },
		subregiao: { rotulo: 'Sub-região', grupo: 'Acompanhamento', tipo: 'texto', padrao: true, dado: 'subregiao_nome', ordem: 'subregiao' },
		situacao: { rotulo: 'Situação', grupo: 'Acompanhamento', tipo: 'situacao', padrao: true, dado: 'situacao', ordem: 'situacao' },
		motivo: { rotulo: 'Motivo da venda perdida', grupo: 'Acompanhamento', tipo: 'texto', dado: 'motivo', ordem: 'motivo' },
		observacoes: extra('observacoes'), chassi: { rotulo: 'Chassi', grupo: 'Veículo', tipo: 'texto', dado: 'chassi', ordem: 'chassi' },
		familia: extra('familia'), fabricante: extra('fabricante'), marca_modelo: extra('marca_modelo'), tipo_veiculo: extra('tipo_veiculo'),
		distribuidor: extra('distribuidor'), quantidade: extra('quantidade', 'numero'),
		municipio: extra('municipio'), uf: extra('uf'), regiao: extra('regiao'), codigo_municipio: extra('codigo_municipio', 'numero'),
		documento: { rotulo: 'CPF/CNPJ', grupo: 'Proprietário', tipo: 'texto', dado: 'documento', ordem: 'documento' },
		atividade: extra('atividade'), endereco: extra('endereco'), bairro: extra('bairro'), estado: extra('estado'), cep: extra('cep'),
		telefones: extra('telefones'), emails: extra('emails'),
	};
}

const ORDENACOES = () => ({
	mes: 't.mes_emplacamentos', produto: 't.produto', placa: 't.placa', proprietario: 't.proprietario', cidade: 't.cidade', subregiao: SUBREGIAO(),
	situacao: SITUACAO, motivo: 't.motivo_vendas_perdidas', chassi: 't.chassi', documento: 't.documento',
});

const ATALHOS = [
	{ nome: 'Pendentes', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: [0] }] } },
	{ nome: 'Vendas perdidas por preço', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: [2] }, { campo: 'motivo', operador: 'contem', valor: 'Preço' }] } },
	{ nome: 'Sem sub-região', definicao: { op: 'E', itens: [{ campo: 'subregiao', operador: 'vazio' }] } },
	{ nome: 'Sem telefone e e-mail', definicao: { op: 'E', itens: [{ campo: 'telefones', operador: 'vazio' }, { campo: 'emails', operador: 'vazio' }] } },
];

module.exports = { TABELA, SITUACAO, SUBREGIAO, MOTIVOS, campos, colunas, ORDENACOES, ATALHOS };
