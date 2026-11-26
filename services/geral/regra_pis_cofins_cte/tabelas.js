/*
 * Tabelas de domínio das Regras de PIS/COFINS do CT-e (SAX desktop: _Shared/forms_cadastro/uFrmCadastroRegraPISCOFINSCTe
 * e os enumerados uEnumTipoOrigemEmpresa, uEnumTipoRegimeTributario, uEnumTipoEmpresa e uEnumTipoPessoa). Os códigos
 * são os gravados em principal.regra_pis_cofins_cte (ENUMs iguais nos 108 bancos que têm a tabela).
 */

const INDIFERENTE = 'INDIFERENTE';
const ORIGENS = { INDIFERENTE: '(Indiferente)', BRASIL: 'Brasil', EXTERIOR: 'Exterior' };
const REGIMES = { INDIFERENTE: '(Indiferente)', SIMPLES_NACIONAL: 'Simples Nacional', SIMPLES: 'Simples Nacional (excesso de sublimite)', NORMAL: 'Normal' };
const TIPOS_EMPRESA = {
	INDIFERENTE: '(Indiferente)', DISTRIBUIDORA: 'Distribuidora', INDUSTRIA: 'Indústria', ONG: 'O.N.G.', ORGAO_PUBLICO_MUNICIPAL: 'Órgão público municipal',
	ORGAO_PUBLICO_ESTADUAL: 'Órgão público estadual', ORGAO_PUBLICO_FEDERAL: 'Órgão público federal', PRESTADOR_SERVICOS: 'Prestadora de serviços',
	REVENDEDORA: 'Revendedora', OUTRO: 'Outro',
};
const PESSOAS = { INDIFERENTE: '(Indiferente)', FISICA: 'Física', JURIDICA: 'Jurídica' };
const SIM_NAO = { INDIFERENTE: '(Indiferente)', S: 'Sim', N: 'Não' };
// UF de fim da prestação, como a lista do desktop (inclui EX, exterior)
const UFS = ['AC', 'AL', 'AM', 'AP', 'BA', 'CE', 'DF', 'ES', 'EX', 'GO', 'MA', 'MG', 'MS', 'MT', 'PA', 'PB', 'PE', 'PI', 'PR', 'RJ', 'RN', 'RO', 'RR', 'RS', 'SC', 'SE', 'SP', 'TO'];

/*
 * Condições da regra: chave da tela (parte.campo), coluna e domínio. O CT-e escolhe a regra com cada condição igual
 * à do conhecimento ou "indiferente".
 */
const CONDICOES = [
	{ parte: 'emitente', campo: 'origem', coluna: 'ORIGEM_EMITENTE', dominio: ORIGENS, rotulo: 'Origem do emitente' },
	{ parte: 'emitente', campo: 'regime', coluna: 'REGIME_TRIBUTARIO_EMITENTE', dominio: REGIMES, rotulo: 'Regime do emitente' },
	{ parte: 'emitente', campo: 'atividade', coluna: 'TIPO_EMPRESA_EMITENTE', dominio: TIPOS_EMPRESA, rotulo: 'Tipo de empresa do emitente' },
	{ parte: 'destinatario', campo: 'origem', coluna: 'ORIGEM_DESTINO', dominio: ORIGENS, rotulo: 'Origem do destinatário' },
	{ parte: 'destinatario', campo: 'pessoa', coluna: 'PESSOA_DESTINO', dominio: PESSOAS, rotulo: 'Pessoa do destinatário' },
	{ parte: 'destinatario', campo: 'consumidor_final', coluna: 'CONSUMIDOR_FINAL_DESTINO', dominio: SIM_NAO, rotulo: 'Consumidor final' },
	{ parte: 'destinatario', campo: 'suframa', coluna: 'SUFRAMA_DESTINO', dominio: SIM_NAO, rotulo: 'SUFRAMA do destinatário' },
	{ parte: 'destinatario', campo: 'atividade', coluna: 'TIPO_EMPRESA_DESTINO', dominio: TIPOS_EMPRESA, rotulo: 'Tipo de empresa do destinatário' },
	{ parte: 'destinatario', campo: 'regime', coluna: 'REGIME_TRIBUTARIO_DESTINO', dominio: REGIMES, rotulo: 'Regime do destinatário' },
];

module.exports = { INDIFERENTE, ORIGENS, REGIMES, TIPOS_EMPRESA, PESSOAS, SIM_NAO, UFS, CONDICOES };
