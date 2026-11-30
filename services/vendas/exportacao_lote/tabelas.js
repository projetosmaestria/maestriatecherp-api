/*
 * Constantes da Exportação em Lote (SAX desktop: VENDAS/ExportarNFe.pas, TForm_ExportarNFe; menu Faturamento >
 * Exportação em Lote, permissão 368.01).
 */

const PERMISSOES = { acessar: '368.01' };

// Abas do desktop: Faturamentos (cad_nf), Conhecimentos de Transporte e MDF-e
const DOCUMENTOS = { notas: 'Faturamentos', cte: 'CT-e', mdfe: 'MDF-e' };
// Tipo (cmbTipoMov) e as transações de cada um (getTipoTransacao)
const MOVIMENTOS = { saidas: 'Saídas', entradas: 'Entradas', todos: 'Todos' };
const TIPOS_TRANSACAO = { saidas: ['V', 'T', 'P', 'D', 'O', 'L'], entradas: ['C'], todos: ['C', 'V', 'T', 'P', 'D', 'O', 'L'] };
// Origem da nota (cmbOrigemNF: série própria ou de terceiro)
const ORIGENS = { todas: 'Todas', propria: 'Própria', terceiro: 'Terceiro' };
// Modelos das séries listadas na aba Faturamentos
const MODELOS_NOTA = ['21', '22', '55', '59', '62', '65', '99'];
const NOMES_MODELO = { 21: 'Comunicação (21)', 22: 'Telecomunicação (22)', 55: 'NF-e', 59: 'CF-e SAT', 62: 'NFCom', 65: 'NFC-e', 99: 'NFS-e', 57: 'CT-e', 58: 'MDF-e' };
// Formato (rdgFormato; a planilha sai pela tela, com o Exportar)
const FORMATOS = { xml: 'XML', pdf: 'PDF (DANFE)' };
// Título do e-mail (param_nfe.OPCAO_TITULO_EMAIL, getTituloEmail do desktop)
const TITULOS_EMAIL = ['CHAVE', 'NF', 'FANTASIA', 'PERSONALIZADO'];

const LIMITES = { lista: 5000, xml: 1000, pdf: 200, email: 200, dias: 400 };

module.exports = { PERMISSOES, DOCUMENTOS, MOVIMENTOS, TIPOS_TRANSACAO, ORIGENS, MODELOS_NOTA, NOMES_MODELO, FORMATOS, TITULOS_EMAIL, LIMITES };
