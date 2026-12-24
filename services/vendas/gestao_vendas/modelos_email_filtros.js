const { DESTINATARIOS, FORMATOS } = require('./tabelas');

/*
 * Filtro avançado e colunas da grid da Configuração de Email (modelos_email.js). A listagem usa os apelidos "m"
 * (configuracao_modelo_email) e "e" (empresas). Mantenha CAMPOS e COLUNAS alinhados.
 */

// O campo é um blob em Windows-1252 com '"' gravado como '¤' (164) e '\' como '¥' (165): ver modelo_email_regras.js
const TEXTO = `CONVERT(REPLACE(REPLACE(CONVERT(m.CONFIGURACAO USING latin1), CHAR(164 USING latin1), CHAR(34 USING latin1)),
	CHAR(165 USING latin1), CHAR(92 USING latin1)) USING utf8)`;
// Vazio (gravado pelo desktop) vale como texto, como na tela e no envio
const FORMATO = "IF(m.FORMATO = 'H', 'H', 'M')";
const TAMANHO = 'LENGTH(m.CONFIGURACAO)';

const campos = () => ({
	codigo: { rotulo: 'Código', grupo: 'Modelo', tipo: 'numero', sql: 'm.ID' },
	descricao: { rotulo: 'Descrição', grupo: 'Modelo', tipo: 'texto', sql: 'm.DESCRICAO' },
	texto: { rotulo: 'Texto do modelo', grupo: 'Modelo', tipo: 'texto', sql: TEXTO },
	empresa: { rotulo: 'Empresa', grupo: 'Envio', tipo: 'lista', sql: 'm.LIG_ID_FILIAL' },
	destinatario: { rotulo: 'Destinatário', grupo: 'Envio', tipo: 'lista', valorTexto: true, sql: 'm.TIPO_DESTINATARIO', semValor: 'm.TIPO_DESTINATARIO IS NULL' },
	formato: { rotulo: 'Formato', grupo: 'Envio', tipo: 'lista', valorTexto: true, sql: FORMATO, semValor: '1 = 0' },
	data_cadastro: { rotulo: 'Data de cadastro', grupo: 'Modelo', tipo: 'data', sql: 'm.DATA_CADASTRO' },
});

// Tipos próprios da tela (desenhados no front): empresa, destinatario, formato e tags. As duas colunas de tags são
// calculadas pela API a partir do texto (sem expressão SQL), por isso não ordenam
const colunas = () => ({
	codigo: { rotulo: 'Código', grupo: 'Modelo', tipo: 'numero', padrao: true, dado: 'id', ordem: 'codigo' },
	descricao: { rotulo: 'Descrição', grupo: 'Modelo', tipo: 'texto', fixa: true, padrao: true, dado: 'descricao', ordem: 'descricao' },
	empresa: { rotulo: 'Empresa', grupo: 'Envio', tipo: 'empresa', padrao: true, dado: 'empresa', ordem: 'empresa' },
	destinatario: { rotulo: 'Destinatário', grupo: 'Envio', tipo: 'destinatario', padrao: true, dado: 'destinatario', ordem: 'destinatario' },
	formato: { rotulo: 'Formato', grupo: 'Envio', tipo: 'formato', padrao: true, dado: 'formato', ordem: 'formato' },
	data_cadastro: { rotulo: 'Cadastro', grupo: 'Modelo', tipo: 'data', padrao: true, dado: 'data_cadastro', ordem: 'data_cadastro' },
	tamanho: { rotulo: 'Tamanho do texto', grupo: 'Texto', tipo: 'numero', sql: TAMANHO },
	tags: { rotulo: 'Quantidade de tags', grupo: 'Texto', tipo: 'numero', dado: 'tags', ordem: false },
	tags_sem_valor: { rotulo: 'Tags sem valor no envio', grupo: 'Texto', tipo: 'tags', dado: 'tags_sem_valor', ordem: false },
});

const ORDENACOES = {
	codigo: 'm.ID', descricao: 'm.DESCRICAO', empresa: 'm.LIG_ID_FILIAL', destinatario: 'm.TIPO_DESTINATARIO', formato: FORMATO, data_cadastro: 'm.DATA_CADASTRO',
};

const ATALHOS = [
	{ nome: 'Modelos em HTML', definicao: { op: 'E', itens: [{ campo: 'formato', operador: 'em', valor: ['H'] }] } },
	{ nome: 'Modelos para fornecedores', definicao: { op: 'E', itens: [{ campo: 'destinatario', operador: 'em', valor: ['F'] }] } },
];

const lista = (valores) => Object.entries(valores).map(([valor, texto]) => ({ valor, texto }));
const opcoes = (empresas) => ({ empresa: empresas.map((e) => ({ valor: String(e.codigo), texto: e.texto })), destinatario: lista(DESTINATARIOS), formato: lista(FORMATOS) });

/** Quem abre a tela (484.01) usa todos os campos. */
const permitido = async () => () => true;

module.exports = { campos, colunas, permitido, opcoes, ORDENACOES, ATALHOS };
