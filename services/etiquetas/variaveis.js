/*
 * Catálogo das variáveis das etiquetas por origem (docs/etiquetas/01_analise.md, seções 1.3 e 4.6).
 *
 * Cada variável: chave (usada no layout como {grupo.campo}), rótulo, grupo, tipo (texto | numero | quantidade | moeda |
 * data | codigo), exemplo (pré-visualização sem registro), nível (documento | item | volume | caixa | extra | geral),
 * permissão quando restrita (custos: 009.11) e o código do desktop (`desktop`, para a importação dos modelos antigos).
 * A origem SQL de cada uma fica em services/etiquetas/dados.js (comentário `sql` aqui, para a documentação).
 *
 * O layout só referencia chaves deste catálogo; chave desconhecida é recusada (422) ao gravar o modelo, e o texto do
 * layout nunca entra em SQL.
 */

const operacionais = require('./variaveis_operacionais');

const ORIGENS = {
	PEDIDO: { rotulo: 'Pedido', unidades: ['DOCUMENTO', 'VOLUME', 'ITEM', 'QUANTIDADE'] },
	FATURAMENTO: { rotulo: 'Faturamento (nota fiscal)', unidades: ['DOCUMENTO', 'VOLUME', 'ITEM', 'QUANTIDADE'] },
	CAIXA: { rotulo: 'Caixa da separação', unidades: ['VOLUME'] },
	// Endereço do estoque (Compras > Estoque > Endereços, decisão 14 de docs/enderecamento/decisoes.md): uma por endereço
	ENDERECO: { rotulo: 'Endereço do estoque', unidades: ['DOCUMENTO'] },
	// Mala direta de clientes (Utilitários > Etiquetas > 086 - Clientes, TForm_EtiqClientes): uma por cliente ou sócio
	CLIENTE: { rotulo: 'Cliente (mala direta)', unidades: ['DOCUMENTO'] },
	// Mala direta de produtos (Utilitários > Mala Direta > Produtos, TForm_EtiqProdutos): uma por linha da tela (× cópias)
	PRODUTO: { rotulo: 'Produto (mala direta)', unidades: ['DOCUMENTO'] },
	// Malas diretas de grades (018, TForm_EtiqGrades), séries/lotes (349, TForm_EtiqSeriesLotes) e veículos (318, TForm_EtiqVeiculos)
	GRADE: { rotulo: 'Grade (mala direta)', unidades: ['DOCUMENTO'] },
	SERIE_LOTE: { rotulo: 'Série/lote (mala direta)', unidades: ['DOCUMENTO'] },
	VEICULO: { rotulo: 'Veículo (mala direta)', unidades: ['DOCUMENTO'] },
	// Ordem de serviço, recebimento, produção: services/etiquetas/variaveis_operacionais.js
	...operacionais.ORIGENS,
};

const UNIDADES = {
	DOCUMENTO: 'Uma por documento (× cópias)',
	VOLUME: 'Uma por volume (n/total); sem volumes, a quantidade é informada na geração',
	ITEM: 'Uma por item (× cópias do item; opcional: × volumes do produto)',
	QUANTIDADE: 'Uma por unidade da quantidade do item',
};

const v = (chave, rotulo, tipo, exemplo, extra = {}) => ({ chave, rotulo, tipo, exemplo, ...extra });

// ---------------------------------------------------------------- grupos comuns
const EMPRESA = [
	v('empresa.razao_social', 'Razão social', 'texto', 'Comercial Exemplo Ltda', { desktop: 'E0', sql: 'empresas.RAZAO_SOCIAL' }),
	v('empresa.fantasia', 'Nome fantasia', 'texto', 'Exemplo Materiais de Construção', { desktop: 'E1', sql: 'empresas.NOME_FANTASIA' }),
	v('empresa.cnpj', 'CNPJ', 'codigo', '11.222.333/0001-81', { desktop: 'E2', sql: 'empresas.CNPJ' }),
	v('empresa.ie', 'Inscrição estadual', 'codigo', '123.45678-90', { desktop: 'E3', sql: 'empresas.INSCRICAO' }),
	v('empresa.endereco', 'Endereço (rua, número)', 'texto', 'Av. Brasil, 1500', { desktop: 'E4', sql: 'empresas.ENDERECO, NUMERO' }),
	v('empresa.bairro', 'Bairro', 'texto', 'Zona 01', { desktop: 'E5', sql: 'empresas.BAIRRO' }),
	v('empresa.cep', 'CEP', 'codigo', '87013-000', { desktop: 'E6', sql: 'empresas.CEP' }),
	v('empresa.cidade', 'Cidade', 'texto', 'Maringá', { sql: 'empresas.CIDADE' }),
	v('empresa.uf', 'UF', 'codigo', 'PR', { sql: 'empresas.ESTADO' }),
	v('empresa.cidade_uf', 'Cidade - UF', 'texto', 'Maringá - PR', { desktop: 'E7', sql: 'empresas.CIDADE - ESTADO' }),
	v('empresa.telefone', 'Telefone', 'texto', '(44) 3025-1000', { desktop: 'E8', sql: 'empresas.TELEFONE' }),
	v('empresa.email', 'E-mail', 'texto', 'contato@exemplo.com.br', { desktop: 'E9', sql: 'empresas.EMAIL' }),
];

const pessoa = (grupo, desk = {}, sqlBase = 'cad_clie') => [
	v(`${grupo}.codigo`, 'Código', 'numero', '1024', { desktop: desk.codigo, sql: `${sqlBase}.CODIGO` }),
	v(`${grupo}.nome`, 'Nome / razão social', 'texto', 'Construtora Horizonte Ltda', { desktop: desk.nome, sql: `${sqlBase}.NOME` }),
	v(`${grupo}.apelido`, 'Apelido / fantasia', 'texto', 'Horizonte Obras', { desktop: desk.apelido, sql: `${sqlBase}.APELIDO` }),
	v(`${grupo}.documento`, 'CPF / CNPJ', 'codigo', '22.333.444/0001-55', { desktop: desk.documento, sql: `${sqlBase}.CPF` }),
	v(`${grupo}.ie_rg`, 'IE / RG', 'codigo', '901.23456-78', { desktop: desk.ie, sql: `${sqlBase}.RG` }),
	v(`${grupo}.endereco`, 'Endereço (rua)', 'texto', 'Rua das Acácias', { desktop: desk.endereco, sql: `${sqlBase}.ENDERECO` }),
	v(`${grupo}.numero`, 'Número', 'texto', '450', { sql: `${sqlBase}.NUMERO` }),
	v(`${grupo}.complemento`, 'Complemento', 'texto', 'Sala 3', { sql: `${sqlBase}.COMPLEMENTO` }),
	v(`${grupo}.endereco_completo`, 'Endereço completo (rua, número - complemento)', 'texto', 'Rua das Acácias, 450 - Sala 3', { sql: `${sqlBase}.ENDERECO, NUMERO - COMPLEMENTO` }),
	v(`${grupo}.bairro`, 'Bairro', 'texto', 'Jardim Alvorada', { desktop: desk.bairro, sql: `${sqlBase}.BAIRRO` }),
	v(`${grupo}.cep`, 'CEP', 'codigo', '87033-120', { desktop: desk.cep, sql: `${sqlBase}.CEP` }),
	v(`${grupo}.cidade`, 'Cidade', 'texto', 'Maringá', { desktop: desk.cidade, sql: `${sqlBase}.CIDADE` }),
	v(`${grupo}.uf`, 'UF', 'codigo', 'PR', { desktop: desk.uf, sql: `${sqlBase}.ESTADO` }),
	v(`${grupo}.cidade_uf`, 'Cidade - UF', 'texto', 'Maringá - PR', { desktop: desk.cidade_uf, sql: `${sqlBase}.CIDADE - ESTADO` }),
	v(`${grupo}.pais`, 'País', 'texto', 'Brasil', { desktop: desk.pais, sql: `${sqlBase}.PAIS` }),
	v(`${grupo}.telefone`, 'Telefone', 'texto', '(44) 3033-2211', { desktop: desk.telefone, sql: `${sqlBase}.TELEFONE_COM` }),
	v(`${grupo}.telefone_residencial`, 'Telefone residencial', 'texto', '(44) 3266-1122', { desktop: desk.residencial, sql: `${sqlBase}.TELEFONE_RES` }),
	v(`${grupo}.celular`, 'Celular', 'texto', '(44) 99876-5432', { desktop: desk.celular, sql: `${sqlBase}.CELULAR` }),
];

const ENTREGA = (desk = {}, sql) => [
	v('entrega.nome', 'Nome de quem recebe', 'texto', 'Construtora Horizonte Ltda', { desktop: desk.nome, sql: sql.nome }),
	v('entrega.endereco', 'Endereço (rua)', 'texto', 'Rua das Acácias', { desktop: desk.endereco, sql: sql.endereco }),
	v('entrega.numero', 'Número', 'texto', '450', { sql: sql.endereco }),
	v('entrega.complemento', 'Complemento', 'texto', 'Sala 3', { sql: sql.endereco }),
	v('entrega.endereco_completo', 'Endereço completo (rua, número - complemento)', 'texto', 'Rua das Acácias, 450 - Sala 3', { sql: sql.endereco }),
	v('entrega.bairro', 'Bairro', 'texto', 'Jardim Alvorada', { desktop: desk.bairro, sql: sql.endereco }),
	v('entrega.cep', 'CEP', 'codigo', '87033-120', { desktop: desk.cep, sql: sql.endereco }),
	v('entrega.cidade', 'Cidade', 'texto', 'Maringá', { desktop: desk.cidade, sql: sql.endereco }),
	v('entrega.uf', 'UF', 'codigo', 'PR', { desktop: desk.uf, sql: sql.endereco }),
	v('entrega.cidade_uf', 'Cidade - UF', 'texto', 'Maringá - PR', { sql: sql.endereco }),
	v('entrega.pais', 'País', 'texto', 'Brasil', { desktop: desk.pais, sql: sql.endereco }),
];

const VOLUME = [
	v('volume.numero', 'Número do volume', 'numero', '1', { desktop: 'V07 / A3', sql: 'contador da geração' }),
	v('volume.total', 'Total de volumes', 'numero', '3', { sql: 'volumes informados, do documento ou soma dos volumes dos itens' }),
	v('volume.texto', 'Volume n/total', 'texto', '1/3', { desktop: 'V07 / A3', sql: 'contador da geração' }),
];

// Volumes informados na cotação de frete do pedido (SAX Separação ao conferir e embalar, ou o desktop em "Cotação de
// Volumes DataFrete"): o volume n da etiqueta é o ITEM n da cotação. Só na origem PEDIDO.
const SQL_VOLUME_COTACAO = 'item_cotacao_frete_pedido (ITEM = número do volume) da cotacao_frete_pedido do pedido';
const VOLUME_PEDIDO = [
	...VOLUME,
	v('volume.peso', 'Peso do volume (kg)', 'quantidade', '12,50', { sql: `${SQL_VOLUME_COTACAO}.PESO` }),
	v('volume.largura', 'Largura do volume', 'quantidade', '40,00', { sql: `${SQL_VOLUME_COTACAO}.LARGURA (cm ou m, conforme a integração Datafrete)` }),
	v('volume.altura', 'Altura do volume', 'quantidade', '30,00', { sql: `${SQL_VOLUME_COTACAO}.ALTURA` }),
	v('volume.comprimento', 'Comprimento do volume', 'quantidade', '60,00', { sql: `${SQL_VOLUME_COTACAO}.COMPRIMENTO` }),
	v('volume.medidas', 'Medidas do volume (L x A x C)', 'texto', '40 x 30 x 60 cm', { sql: `${SQL_VOLUME_COTACAO}: largura x altura x comprimento e a unidade` }),
	v('volume.cubagem', 'Cubagem do volume (m³)', 'quantidade', '0,0720', { sql: `${SQL_VOLUME_COTACAO}: largura × altura × comprimento em m³` }),
];

const GERAL = [
	v('geral.data', 'Data de hoje', 'data', '11/11/2026', { desktop: 'G1', sql: 'data da geração' }),
	v('geral.data_extenso', 'Data de hoje por extenso', 'texto', '11 de novembro de 2026', { desktop: 'G2', sql: 'data da geração' }),
	v('geral.hora', 'Hora da geração', 'texto', '14:30', { sql: 'hora da geração' }),
	v('geral.usuario', 'Usuário que gerou', 'texto', 'Demonstração', { sql: 'cad_vend.APELIDO do usuário logado' }),
	v('geral.copia', 'Número da cópia', 'numero', '1', { desktop: 'Z9', sql: 'contador da geração' }),
];

const EXTRAS = [
	v('extra.texto1', 'Texto digitado 1', 'texto', 'Frágil', { desktop: 'F0', sql: 'digitado na geração' }),
	v('extra.texto2', 'Texto digitado 2', 'texto', 'Não empilhar', { desktop: 'F1', sql: 'digitado na geração' }),
	v('extra.texto3', 'Texto digitado 3', 'texto', 'Entregar no período da manhã', { desktop: 'F2', sql: 'digitado na geração' }),
];

// ---------------------------------------------------------------- pedido (cad_orca + pro_orca)
const PEDIDO = [
	v('pedido.numero', 'Número do pedido', 'numero', '1250', { desktop: 'A21', sql: 'cad_orca.CODIGO' }),
	v('pedido.data', 'Data do pedido', 'data', '10/11/2026', { sql: 'cad_orca.DATA_PEDIDO (ou DATA_CADASTRO)' }),
	v('pedido.codigo_externo', 'Código externo', 'texto', '889900', { desktop: 'A24', sql: 'cad_orca.COD_EXTERNO' }),
	v('pedido.identificacao', 'Identificação interna', 'texto', 'OBRA-17', { desktop: 'A25', sql: 'cad_orca.ID_INTERNA' }),
	v('pedido.numero_cliente', 'Número do pedido do cliente', 'texto', 'OC-4471', { sql: 'cad_orca.NUMERO_CLI' }),
	v('pedido.tipo', 'Tipo do pedido', 'texto', 'Venda balcão', { desktop: 'T01', sql: 'tipos_pedidos.TIPO' }),
	v('pedido.situacao', 'Situação', 'codigo', 'AP', { sql: 'cad_orca.SITUACAO' }),
	v('pedido.previsao_entrega', 'Previsão de entrega', 'data', '14/11/2026', { desktop: 'V03', sql: 'cad_orca.PREVISAO_ENTREGA' }),
	v('pedido.volumes', 'Volumes do pedido', 'quantidade', '3', { desktop: 'V05', sql: 'cad_orca.QUANTIDADE' }),
	v('pedido.peso_bruto', 'Peso bruto (kg)', 'quantidade', '48,50', { sql: 'cad_orca.PESO_BRUTO' }),
	v('pedido.peso_liquido', 'Peso líquido (kg)', 'quantidade', '46,00', { sql: 'cad_orca.PESO_LIQUIDO' }),
	v('pedido.valor_total', 'Valor total', 'moeda', '1.234,56', { sql: 'cad_orca.TOTAL_GERAL' }),
	v('pedido.vendedor', 'Vendedor', 'texto', 'Carla Menezes Duarte', { desktop: 'A23 / A26', sql: 'cad_vend.NOME' }),
	v('pedido.vendedor_apelido', 'Vendedor (apelido)', 'texto', 'Carla Menezes', { sql: 'cad_vend.APELIDO' }),
	v('pedido.contato', 'Contato', 'texto', 'Sr. Paulo', { sql: 'cad_orca.CONTATO' }),
	v('pedido.observacao_entrega', 'Informação de entrega', 'texto', 'Portão lateral', { sql: 'cad_orca.INFO_ENTREGA' }),
	v('pedido.transportadora', 'Transportadora', 'texto', 'Rápido Norte Transportes', { sql: 'cad_forn.RAZAO_SOCIAL (cad_orca.TRANSPORTADORA)' }),
	v('pedido.transportadora_cnpj', 'CNPJ da transportadora', 'codigo', '33.444.555/0001-66', { sql: 'cad_forn.CNPJ' }),
	v('pedido.rastreio', 'Código de rastreamento', 'codigo', 'AA123456789BR', { sql: 'codigo_rastreamento.COD_RASTREIO (COD_ORCAMENTO)' }),
];

const ITEM_PEDIDO = [
	v('item.sequencia', 'Sequência do item', 'numero', '1', { sql: 'pro_orca.SEQUENCIA' }),
	v('item.codigo', 'Código do produto', 'numero', '1043', { desktop: 'A06', sql: 'pro_orca.PRODUTO' }),
	v('item.codigo_barras', 'Código de barras (nº do fabricante)', 'codigo', '7891234567895', { desktop: 'A07', sql: 'cad_prod.NUM_FABRICANTE' }),
	v('item.referencia', 'Referência (nº original)', 'texto', 'REF-220', { desktop: 'A08', sql: 'cad_prod.NUM_ORIGINAL' }),
	v('item.outro_codigo', 'Outro código', 'texto', 'X-77', { sql: 'cad_prod.OUTRO_COD' }),
	v('item.descricao', 'Descrição', 'texto', 'Cimento CP II 50 kg', { desktop: 'A10', sql: 'cad_prod.DESCRICAO' }),
	v('item.descricao_reduzida', 'Descrição reduzida', 'texto', 'Cimento 50kg', { desktop: 'A11', sql: 'cad_prod.DESCR_REDUZ' }),
	v('item.complemento', 'Complemento do item', 'texto', 'Entrega paletizada', { desktop: 'A73', sql: 'pro_orca.COMPLEMENTO' }),
	v('item.grupo', 'Grupo', 'texto', 'Cimentos e argamassas', { desktop: 'A12', sql: 'cad_pgru.NOME' }),
	v('item.marca', 'Marca', 'texto', 'Votoran', { desktop: 'A13', sql: 'cad_pmar.DESCRICAO' }),
	v('item.unidade', 'Unidade', 'codigo', 'SC', { sql: 'pro_orca.UNIDADE' }),
	v('item.quantidade', 'Quantidade', 'quantidade', '10', { desktop: 'A09', sql: 'pro_orca.QUANTIDADE' }),
	v('item.quantidade_separada', 'Quantidade separada', 'quantidade', '10', { desktop: 'T03', sql: 'pro_orca.QTDE_SEPARADA' }),
	v('item.peso', 'Peso do produto (kg)', 'quantidade', '50,00', { sql: 'cad_prod.peso' }),
	v('item.preco_unitario', 'Preço unitário no pedido', 'moeda', '38,90', { sql: 'pro_orca.UNITARIO' }),
	v('item.preco_venda', 'Preço de venda da tabela do item', 'moeda', '41,50', { desktop: 'A16', sql: 'prod_tabprecos.PRECO (pro_orca.TABELA)' }),
	v('item.custo_medio', 'Custo médio', 'moeda', '27,10', { desktop: 'A14', permissao: '009.11', sql: 'cad_prod.CUSTO_MEDIO' }),
	v('item.ultimo_custo', 'Último custo', 'moeda', '28,30', { desktop: 'A15', permissao: '009.11', sql: 'cad_prod.ULT_CUSTO' }),
	v('item.local', 'Local do produto no setor', 'texto', 'Corredor 3 - P2', { desktop: 'A17', sql: 'prod_setor.LOCAL_PRODUTO (setor escolhido na geração)' }),
	v('item.ordem_compra', 'Ordem de compra do cliente', 'texto', 'OC-4471', { desktop: 'A27', sql: 'pro_orca.ORDEM_COMPRA' }),
	v('item.item_ordem_compra', 'Item da ordem de compra', 'numero', '2', { desktop: 'A28', sql: 'pro_orca.ITEM_ORDEM_COMPRA' }),
	v('item.contato', 'Contato do item', 'texto', 'Eng. Marta', { desktop: 'A75', sql: 'cli_cont.NOME (pro_orca.CONTATO_ID)' }),
	v('item.volumes_produto', 'Volumes do produto (cadastro)', 'quantidade', '1', { desktop: 'V01', sql: 'cad_prod.VOLUMES' }),
	v('item.caracteristica', 'Característica do produto (descrição/unidade/valor)', 'texto', 'Potência/W/50000', { sql: 'carac_prod + caracteristicas (a primeira do produto, como a etiqueta de despacho do desktop)' }),
	v('item.caracteristica_pedido1', 'Característica 1 informada no pedido (valor e unidade)', 'texto', '2,50 M', { desktop: 'A18', sql: 'carac_orca.VALOR caracteristicas.UNIDADE (1ª do item)' }),
	v('item.caracteristica_pedido2', 'Característica 2 informada no pedido', 'texto', '1,20 M', { desktop: 'A19', sql: 'carac_orca (2ª do item)' }),
	v('item.caracteristica_pedido3', 'Característica 3 informada no pedido', 'texto', '', { desktop: 'A20', sql: 'carac_orca (3ª do item)' }),
	v('item.quantidade_caracteristica', 'Quantidade ÷ características do pedido (peças)', 'quantidade', '4', { desktop: 'A22', sql: 'pro_orca.QUANTIDADE ÷ (produto dos valores de carac_orca)' }),
];

// ---------------------------------------------------------------- faturamento (cad_nf + mvto_produtos)
const NOTA = [
	v('nota.numero', 'Número da nota', 'numero', '1523', { desktop: 'F4', sql: 'cad_nf.NUMERO_NF' }),
	v('nota.numero_formatado', 'Número com 9 dígitos (000.001.523)', 'codigo', '000.001.523', { sql: 'cad_nf.NUMERO_NF' }),
	v('nota.serie', 'Série', 'codigo', '1', { desktop: 'F3', sql: 'series.SERIE' }),
	v('nota.serie_numero', 'Série-número', 'codigo', '1-1523', { desktop: 'A0', sql: 'series.SERIE-cad_nf.NUMERO_NF' }),
	v('nota.chave', 'Chave de acesso (44 dígitos)', 'codigo', '41261111222333000181550010000015231520001523', { desktop: 'A9', sql: 'cad_nf.CHAVE_NFE' }),
	v('nota.chave_formatada', 'Chave de acesso em grupos de 4', 'codigo', '4126 1111 2223 3300 0181 5500 1000 0015 2315 2000 1523', { sql: 'cad_nf.CHAVE_NFE' }),
	v('nota.protocolo', 'Protocolo de autorização', 'codigo', '141260001001523', { sql: 'cad_nf.PROTOCOLO_NFE' }),
	v('nota.protocolo_data', 'Data e hora da autorização', 'texto', '10/11/2026 10:01:00', { sql: 'xml_fatur.XML_NFE (protNFe/dhRecbto)' }),
	v('nota.autorizacao', 'Autorização (protocolo e data, ou contingência)', 'texto', 'Protocolo 141260001001523 - 10/11/2026 10:01:00', { sql: 'cad_nf.PROTOCOLO_NFE / DATA_HORA_CONTINGENCIA' }),
	v('nota.aviso_ambiente', 'Aviso de homologação (sem valor fiscal)', 'texto', '', { sql: 'cad_nf.AMBIENTE_NFE = 2' }),
	v('nota.emissao', 'Data de emissão', 'data', '10/11/2026', { desktop: 'A6', sql: 'cad_nf.DATA_EMISSAO' }),
	v('nota.saida', 'Data de saída', 'data', '10/11/2026', { sql: 'cad_nf.DATA_SAIDA_ENTRADA' }),
	v('nota.hora_saida', 'Hora de saída', 'texto', '15:00', { sql: 'cad_nf.HORA_SAIDA_ENTRADA' }),
	v('nota.tipo_operacao', 'Tipo da operação (0 entrada, 1 saída)', 'codigo', '1', { sql: 'transacoes.ENT_SAI' }),
	v('nota.tipo_operacao_texto', 'Tipo da operação (Entrada/Saída)', 'texto', 'Saída', { sql: 'transacoes.ENT_SAI' }),
	v('nota.natureza', 'Natureza da operação (transação)', 'texto', 'Venda de mercadoria', { sql: 'transacoes.NOME' }),
	v('nota.valor_total', 'Valor total da nota', 'moeda', '1.234,56', { desktop: 'A5', sql: 'cad_nf.TOTAL_NF' }),
	v('nota.valor_produtos', 'Valor dos produtos', 'moeda', '1.180,00', { sql: 'cad_nf.TOTAL_PRODUTOS' }),
	v('nota.peso_bruto', 'Peso bruto (kg)', 'quantidade', '48,50', { desktop: 'A1', sql: 'cad_nf.PESO_BRUTO' }),
	v('nota.peso_liquido', 'Peso líquido (kg)', 'quantidade', '46,00', { desktop: 'A2', sql: 'cad_nf.PESO_LIQUIDO' }),
	v('nota.peso_por_volume', 'Peso bruto por volume (kg)', 'quantidade', '16,17', { sql: 'cad_nf.PESO_BRUTO / QUANTIDADE' }),
	v('nota.volumes', 'Volumes da nota', 'quantidade', '3', { sql: 'cad_nf.QUANTIDADE' }),
	v('nota.especie', 'Espécie dos volumes', 'texto', 'Caixa', { desktop: 'A4', sql: 'cad_nf.ESPECIE' }),
	v('nota.marca_volumes', 'Marca dos volumes', 'texto', 'Exemplo', { desktop: 'B3', sql: 'cad_nf.MARCA' }),
	v('nota.numeracao_volumes', 'Numeração dos volumes', 'texto', '1 a 3', { desktop: 'B4', sql: 'cad_nf.NUMERO' }),
	v('nota.pedido', 'Número do pedido', 'numero', '1250', { desktop: 'A7', sql: 'cad_nf.PEDIDO' }),
	v('nota.identificacao', 'Identificação interna', 'texto', 'OBRA-17', { desktop: 'A8', sql: 'cad_nf.ID_INTERNA' }),
	v('nota.pedido_compra', 'Pedido(s) de compra automático(s)', 'texto', '310, 311', { desktop: 'H0', sql: 'pedido_compra_automatico.PEDIDO_COMPRA_ID' }),
	v('nota.rastreio', 'Código de rastreamento', 'codigo', 'AA123456789BR', { sql: 'codigo_rastreamento.COD_RASTREIO (COD_NF)' }),
	v('nota.dados_adicionais', 'Dados adicionais', 'texto', 'Pedido do cliente OC-4471', { sql: 'cad_nf.DADOS1..DADOS5' }),
];

const TRANSPORTE = [
	v('transporte.transportadora', 'Transportadora', 'texto', 'Rápido Norte Transportes', { desktop: 'B0', sql: 'cad_forn.RAZAO_SOCIAL (cad_nf.TRANSPORTADORA)' }),
	v('transporte.cnpj', 'CNPJ da transportadora', 'codigo', '33.444.555/0001-66', { sql: 'cad_forn.CNPJ' }),
	v('transporte.placa', 'Placa do veículo', 'codigo', 'ABC1D23', { desktop: 'B1', sql: 'cad_nf.PLACA_VEICULO' }),
	v('transporte.uf_veiculo', 'UF do veículo', 'codigo', 'PR', { desktop: 'B2', sql: 'cad_nf.ESTADO_VEICULO' }),
	v('transporte.modalidade', 'Modalidade do frete', 'texto', 'Por conta do emitente (CIF)', { desktop: 'B5', sql: 'cad_nf.FRETE' }),
];

const ITEM_NOTA = [
	v('item.sequencia', 'Item da nota', 'numero', '1', { sql: 'mvto_produtos.ITEM' }),
	v('item.codigo', 'Código do produto', 'numero', '1043', { desktop: 'G0', sql: 'mvto_produtos.PRODUTO' }),
	v('item.descricao', 'Descrição', 'texto', 'Cimento CP II 50 kg', { desktop: 'G1', sql: 'cad_prod.DESCRICAO' }),
	v('item.descricao_reduzida', 'Descrição reduzida', 'texto', 'Cimento 50kg', { sql: 'cad_prod.DESCR_REDUZ' }),
	v('item.referencia', 'Identificação 1 (nº original)', 'texto', 'REF-220', { desktop: 'G2', sql: 'cad_prod.NUM_ORIGINAL' }),
	v('item.outro_codigo', 'Identificação 2 (outro código)', 'texto', 'X-77', { desktop: 'G3', sql: 'cad_prod.OUTRO_COD' }),
	v('item.codigo_barras', 'Código de barras (nº do fabricante)', 'codigo', '7891234567895', { sql: 'cad_prod.NUM_FABRICANTE' }),
	v('item.complemento', 'Complemento do item', 'texto', 'Entrega paletizada', { sql: 'mvto_produtos.COMPLEMENTO' }),
	v('item.unidade', 'Unidade', 'codigo', 'SC', { sql: 'mvto_produtos.UNIDADE' }),
	v('item.quantidade', 'Quantidade', 'quantidade', '10', { sql: 'mvto_produtos.QUANTIDADE' }),
	v('item.peso', 'Peso do produto (kg)', 'quantidade', '50,00', { sql: 'cad_prod.peso' }),
	v('item.volumes_produto', 'Volumes do produto (cadastro)', 'quantidade', '1', { desktop: 'G4', sql: 'cad_prod.VOLUMES' }),
	v('item.custo_medio', 'Custo médio', 'moeda', '27,10', { permissao: '009.11', sql: 'cad_prod.CUSTO_MEDIO' }),
];

// ---------------------------------------------------------------- caixa da separação (caixa_separacao)
const CAIXA = [
	v('caixa.numero', 'Número da caixa no pedido', 'numero', '1', { sql: 'ordem de caixa_separacao.ID no pedido' }),
	v('caixa.total', 'Total de caixas do pedido', 'numero', '2', { sql: 'COUNT(caixa_separacao) do pedido' }),
	v('caixa.texto', 'Caixa n/total', 'texto', '1/2', { sql: 'caixa_separacao' }),
	v('caixa.codigo', 'Código interno da caixa', 'numero', '87', { sql: 'caixa_separacao.ID' }),
	v('caixa.codigo_barras', 'Código de barras da caixa', 'codigo', '000870001250', { sql: 'caixa_separacao.CODIGO_BARRAS_CAIXA' }),
	v('caixa.peso', 'Peso da caixa (kg)', 'quantidade', '12,40', { sql: 'caixa_separacao.PESO' }),
	v('caixa.quantidade', 'Quantidade separada na caixa', 'quantidade', '24', { sql: 'caixa_separacao.QTDE_SEPARADA' }),
	v('caixa.faturada', 'Caixa faturada (Sim/Não)', 'texto', 'Não', { sql: 'caixa_separacao.FATURADA' }),
];

// ---------------------------------------------------------------- endereço do estoque (principal.enderecamento)
// Direções da seta (enum enderecamento.seta), na ordem do cadastro; o desenho sai no elemento "seta" do layout.
const SETAS = { C: 'Cima', B: 'Baixo', D: 'Direita', E: 'Esquerda', CD: 'Cima e direita', CE: 'Cima e esquerda', BD: 'Baixo e direita', BE: 'Baixo e esquerda' };
const ENDERECO = [
	v('endereco.codigo', 'Código do endereço (o que o aplicativo lê no QR Code)', 'numero', '125', { sql: 'enderecamento.codigo' }),
	v('endereco.nome', 'Nome do endereço', 'texto', 'A1-03', { sql: 'enderecamento.nome' }),
	v('endereco.area', 'Área', 'texto', 'Depósito – porta-paletes', { sql: 'enderecamento_area.descricao' }),
	v('endereco.setor', 'Setor de endereçamento', 'texto', 'Rua A', { sql: 'enderecamento_setor.descricao' }),
	v('endereco.area_setor', 'Área / setor de endereçamento', 'texto', 'Depósito – porta-paletes / Rua A', { sql: 'enderecamento_area.descricao / enderecamento_setor.descricao' }),
	v('endereco.setor_estoque', 'Setor de estoque', 'texto', 'Depósito', { sql: 'setores.NOME (enderecamento_area.setor_id)' }),
	v('endereco.empresa', 'Empresa (nome como na tela)', 'texto', 'Exemplo Materiais', { sql: 'empresas: nome reduzido, fantasia ou razão (parâmetro EXIBIR_NOME_FILIAL)' }),
	v('endereco.empresa_codigo', 'Código da empresa (filial)', 'numero', '1', { sql: 'enderecamento.id_filial' }),
	v('endereco.seta', 'Seta (texto: Cima, Baixo e direita...)', 'texto', 'Cima e direita', { sql: 'enderecamento.seta' }),
	v('endereco.seta_codigo', 'Seta (código C, B, D, E, CD, CE, BD ou BE; use no elemento Seta)', 'codigo', 'CD', { sql: 'enderecamento.seta' }),
];

// ---------------------------------------------------------------- mala direta de clientes (EtiqClientes.pas)
// O endereço (principal, de cobrança ou de entrega) é escolhido na geração; cobrança/entrega sem rua usam o principal.
const CLIENTE_MALA = [
	v('cliente.endereco_numero', 'Endereço (rua, número)', 'texto', 'Rua das Acácias, 450', { desktop: 'A6', sql: 'cad_clie.ENDERECO, NUMERO (ou _C / _E)' }),
	v('cliente.contato', 'Contato principal', 'texto', 'Mariana Souza', { desktop: 'A3', sql: 'cli_cont.NOME (SEQUENCIA = 1)' }),
	v('cliente.email', 'E-mail', 'texto', 'compras@horizonte.com.br', { sql: 'cad_clie.EMAIL' }),
	v('cliente.nascimento', 'Data de nascimento / fundação', 'data', '15/03/1985', { sql: 'cad_clie.DATA_NASC' }),
	v('cliente.vendedor_codigo', 'Código do vendedor', 'numero', '12', { desktop: 'B1', sql: 'cad_clie.VENDEDOR' }),
	v('cliente.vendedor', 'Nome do vendedor', 'texto', 'Carlos Pereira', { desktop: 'B2', sql: 'cad_vend.NOME' }),
	v('cliente.vendedor_apelido', 'Apelido do vendedor', 'texto', 'Carlos', { desktop: 'B3', sql: 'cad_vend.APELIDO' }),
];
const SOCIO = [
	v('socio.nome', 'Nome do sócio', 'texto', 'Roberto Almeida', { desktop: 'B8', sql: 'cli_socios.SOCIO' }),
	v('socio.cpf', 'CPF do sócio', 'codigo', '123.456.789-09', { sql: 'cli_socios.CPF' }),
	v('socio.nascimento', 'Nascimento do sócio', 'data', '22/08/1970', { desktop: 'B9', sql: 'cli_socios.DATA_NASC' }),
];
const MALA = [
	v('mala.quantidade', 'Quantidade (digitada na tela)', 'numero', '1', { desktop: 'B4', sql: 'digitado na geração, por cliente' }),
	v('mala.dados1', 'Dados adicionais 1 (digitado na tela)', 'texto', 'Promoção de dezembro', { desktop: 'B5', sql: 'digitado na geração, por cliente' }),
	v('mala.dados2', 'Dados adicionais 2 (digitado na tela)', 'texto', 'Cupom NATAL10', { desktop: 'B6', sql: 'digitado na geração, por cliente' }),
	v('mala.dados3', 'Dados adicionais 3 (digitado na tela)', 'texto', 'Válido até 31/12', { desktop: 'B7', sql: 'digitado na geração, por cliente' }),
];

// ---------------------------------------------------------------- produto (mala direta de produtos)
// Linha da tela: produto do cadastro ou item de orçamento, pedido, faturamento ou lote de montagem. Desktop: a
// etiqueta personalizada (UProdutoUtils.pas); o código da térmica (bloco de 24 da 1.ª coluna) / o dos formatos M, H e C.
// Preços com o índice dos produtos indexados (parametros.INDICE), da tabela da linha.
const SQL_PRECO = 'prod_tabprecos da tabela da linha (× índice dos indexados)';
const PRODUTO = [
	v('produto.codigo', 'Código', 'numero', '1043', { desktop: 'A00 / A0', sql: 'cad_prod.CODIGO' }),
	v('produto.codigo_barras', 'Código de barras (nº do fabricante)', 'codigo', '7891234567895', { desktop: 'A01 / A1', sql: 'cad_prod.NUM_FABRICANTE' }),
	v('produto.codigo_barras_unidade', 'Código de barras da unidade', 'codigo', '17891234567892', { desktop: 'C30', sql: 'unid_prod.CODIGO_BARRAS (unidade da linha)' }),
	v('produto.referencia', 'Referência (nº original)', 'texto', 'REF-220', { desktop: 'A02 / A2', sql: 'cad_prod.NUM_ORIGINAL' }),
	v('produto.outro_codigo', 'Outro código', 'texto', 'X-77', { desktop: 'A03', sql: 'cad_prod.OUTRO_COD' }),
	v('produto.descricao', 'Descrição', 'texto', 'Cimento CP II 50 kg', { desktop: 'A04 / A3', sql: 'cad_prod.DESCRICAO (com a referência da linha, quando escolhida)' }),
	v('produto.descricao_reduzida', 'Descrição reduzida', 'texto', 'Cimento 50kg', { desktop: 'A05 / D7', sql: 'cad_prod.DESCR_REDUZ' }),
	v('produto.aplicacao', 'Aplicação', 'texto', 'Alvenaria e reboco', { desktop: 'A09', sql: 'cad_prod.APLICACAO' }),
	v('produto.grupo', 'Grupo', 'texto', 'Cimentos e argamassas', { desktop: 'A14 / E0', sql: 'cad_pgru.NOME' }),
	v('produto.subgrupo', 'Subgrupo', 'texto', 'Cimento comum', { desktop: 'E1', sql: 'subgrupos.DESCRICAO (do grupo do produto)' }),
	v('produto.marca', 'Marca', 'texto', 'Votoran', { desktop: 'A15', sql: 'cad_pmar.DESCRICAO' }),
	v('produto.grade', 'Grade', 'texto', '12/Cimento', { desktop: 'E2', sql: 'grades.CODIGO/DESCRICAO' }),
	v('produto.ncm', 'NCM', 'codigo', '2523.29.10', { desktop: 'J00', sql: 'class_fiscal.NCM' }),
	v('produto.unidade', 'Unidade', 'codigo', 'SC', { desktop: 'U01', sql: 'unid_prod.SIGLA (unidade da linha; sem ela, a de fator 1)' }),
	v('produto.volumes', 'Volumes (cadastro)', 'quantidade', '1', { sql: 'cad_prod.VOLUMES' }),
	v('produto.local', 'Local do produto no setor', 'texto', 'Corredor 3 - P2', { desktop: 'A21 / B3', sql: 'prod_setor.LOCAL_PRODUTO (setor escolhido ou o do colaborador)' }),
	v('produto.preco', 'Preço de venda', 'moeda', '41,50', { desktop: 'A18 / A6', sql: `${SQL_PRECO}.PRECO` }),
	v('produto.promocao', 'Preço promocional', 'moeda', '37,90', { desktop: 'A19 / A8', sql: `${SQL_PRECO}.PROMOCAO (vazio sem promoção)` }),
	v('produto.validade_promocao', 'Validade da promoção', 'data', '31/12/2026', { desktop: 'A20 / B0', sql: 'prod_tabprecos.VALID_PROM (vazio sem data)' }),
	v('produto.preco_vigente', 'Preço vigente (promoção válida ou preço de venda)', 'moeda', '37,90', { sql: `${SQL_PRECO}: promoção com validade de hoje em diante (ou sem data); senão o preço` }),
	v('produto.preco_minimo', 'Preço mínimo', 'moeda', '35,00', { desktop: 'M01 / E14', sql: `${SQL_PRECO}.PRECO_MINIMO` }),
	...[2, 3, 4, 5, 6, 10, 12].map((n) => v(`produto.preco_${n}x`, `Preço em ${n}x (preço ÷ ${n})`, 'moeda', (41.5 / n).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }), { desktop: 'T00…', sql: `${SQL_PRECO}.PRECO ÷ ${n}` })),
	v('produto.tabela', 'Tabela de preços', 'texto', 'Varejo', { sql: 'tab_precos.DESCRICAO (tabela da linha)' }),
	v('produto.custo_medio', 'Custo médio', 'moeda', '27,10', { desktop: 'A16 / A4', permissao: '009.11', sql: 'cad_prod.CUSTO_MEDIO (× índice)' }),
	v('produto.ultimo_custo', 'Último custo', 'moeda', '28,30', { desktop: 'A17 / A5', permissao: '009.11', sql: 'cad_prod.ULT_CUSTO (× índice)' }),
];
const LINHA_PRODUTO = [
	v('linha.quantidade', 'Quantidade (da linha)', 'quantidade', '10', { desktop: 'Q00 / B2', sql: 'quantidade da linha (do item do documento ou digitada)' }),
	v('linha.copias', 'Cópias da linha', 'numero', '3', { sql: 'cópias da linha' }),
	v('linha.dados_adicionais', 'Dados adicionais (digitado na tela)', 'texto', 'Oferta da semana', { desktop: 'A22 / D8', sql: 'digitado na tela, por linha' }),
	v('linha.serie_lote', 'Série/lote', 'texto', 'L2611 / S000123', { desktop: 'L00 / S00', sql: 'lotes_series.LOTE / SERIE (escolhido na linha)' }),
	v('linha.validade_lote', 'Validade do lote', 'data', '30/06/2027', { desktop: 'L11 / L10', sql: 'lotes_series.DATA_VALID' }),
	v('linha.fabricacao_lote', 'Fabricação do lote', 'data', '15/12/2026', { sql: 'lotes_series.DATA_FABRIC' }),
	v('linha.referencia', 'Referência do produto (cadastro de referências)', 'texto', 'AZUL-40', { desktop: 'R00 / R0', sql: 'cad_prod_referencia.REFERENCIA (escolhida na linha ou do item)' }),
	v('linha.codigo_barras_referencia', 'Código de barras da referência', 'codigo', '7890000000017', { sql: 'cad_prod_referencia.COD_BARRAS' }),
];
const DOCUMENTO_PRODUTO = [
	v('documento.tipo', 'Origem da linha', 'texto', 'Pedido', { sql: 'Cadastro, Orçamento, Pedido, Faturamento ou Lote de montagem' }),
	v('documento.numero', 'Número do documento', 'numero', '4471', { desktop: 'P44 / D3', sql: 'cad_orca.CODIGO, cad_nf.NUMERO_NF ou cad_lote.CODIGO' }),
	v('documento.pedido', 'Pedido', 'numero', '4471', { desktop: 'P44 / D3', sql: 'cad_orca.CODIGO, cad_nf.PEDIDO ou pro_lote.PEDIDO' }),
	v('documento.item', 'Item do documento', 'numero', '2', { sql: 'pro_orca.SEQUENCIA, mvto_produtos.ITEM ou pro_lote.ITEM' }),
	v('documento.complemento', 'Complemento do item', 'texto', 'Entrega paletizada', { desktop: 'D1', sql: 'pro_orca.COMPLEMENTO, mvto_produtos.COMPLEMENTO ou pro_lote.OBSERVACAO' }),
	v('documento.cliente_codigo', 'Código do cliente', 'numero', '1024', { desktop: 'P32', sql: 'cliente do documento (no lote, o do pedido do item)' }),
	v('documento.cliente', 'Cliente / destinatário', 'texto', 'Construtora Horizonte Ltda', { desktop: 'P36 / D2', sql: 'cad_clie.NOME (nota de fornecedor: cad_forn.RAZAO_SOCIAL)' }),
	v('documento.cidade', 'Cidade do cliente', 'texto', 'Maringá', { desktop: 'D4', sql: 'cad_clie.CIDADE' }),
	v('documento.uf', 'UF do cliente', 'codigo', 'PR', { desktop: 'D5', sql: 'cad_clie.ESTADO' }),
	v('documento.transportadora', 'Transportadora', 'texto', 'Transportes Rápido Sul', { desktop: 'D6', sql: 'cad_forn.RAZAO_SOCIAL (TRANSPORTADORA do documento)' }),
	v('documento.tipo_pedido', 'Tipo de pedido', 'texto', 'Venda', { desktop: 'P48', sql: 'tipos_pedidos.TIPO' }),
	v('documento.lote_montagem', 'Lote de montagem', 'numero', '88', { desktop: 'P28', sql: 'pro_lote.LOTE' }),
];

// ---------------------------------------------------------------- grade (mala direta de grades)
// No desktop a etiqueta de grades é posicional (cada linha do modelo diz o campo): só os campos fixos têm código.
const SQL_PRECO_GRADE = (tabela) => `grade_tabprecos da tabela ${tabela} (× índice das indexadas)`;
const precosDaGrade = (sufixo, nome, tabela, exemplo) => [
	v(`grade.preco${sufixo}`, `Preço de venda${nome}`, 'moeda', exemplo[0], { sql: `${SQL_PRECO_GRADE(tabela)}.PRECO` }),
	v(`grade.promocao${sufixo}`, `Preço promocional${nome}`, 'moeda', exemplo[1], { sql: `${SQL_PRECO_GRADE(tabela)}.PROMOCAO (vazio sem promoção)` }),
	v(`grade.validade_promocao${sufixo}`, `Validade da promoção${nome}`, 'data', '31/12/2026', { sql: 'grade_tabprecos.VALID_PROM (vazio sem promoção)' }),
	v(`grade.preco_vigente${sufixo}`, `Preço vigente (promoção válida ou preço de venda)${nome}`, 'moeda', exemplo[1], { sql: `${SQL_PRECO_GRADE(tabela)}: promoção com validade de hoje em diante (ou sem data); senão o preço` }),
	v(`grade.tabela${sufixo}`, `Nome da tabela de preços${nome}`, 'texto', exemplo[2], { sql: `tab_precos.DESCRICAO (${tabela})` }),
];
const GRADE = [
	v('grade.codigo', 'Código', 'numero', '12', { sql: 'grades.CODIGO' }),
	v('grade.codigo_barras', 'Código de barras (nº do fabricante)', 'codigo', '7891234567895', { sql: 'grades.NUM_FABRICANTE' }),
	v('grade.referencia', 'Referência (nº original)', 'texto', 'CAM-220', { sql: 'grades.NUM_ORIGINAL' }),
	v('grade.outro_codigo', 'Outro código', 'texto', 'X-77', { sql: 'grades.OUTRO_COD' }),
	v('grade.descricao', 'Descrição', 'texto', 'Camiseta básica algodão', { sql: 'grades.DESCRICAO' }),
	v('grade.descricao_reduzida', 'Descrição reduzida', 'texto', 'Camiseta básica', { sql: 'grades.DESCR_REDUZ' }),
	v('grade.grupo', 'Grupo', 'texto', 'Vestuário', { sql: 'cad_pgru.NOME' }),
	v('grade.subgrupo', 'Subgrupo', 'texto', 'Camisetas', { sql: 'subgrupos.DESCRICAO (do grupo da grade)' }),
	v('grade.marca', 'Marca', 'texto', 'Exemplo Wear', { sql: 'cad_pmar.DESCRICAO' }),
	v('grade.local', 'Local', 'texto', 'Corredor 3 - P2', { sql: 'grades.LOCAL_PRODUTO' }),
	...precosDaGrade('', '', 'padrão do colaborador', ['59,90', '49,90', 'Varejo']),
	...precosDaGrade('_consulta1', ' (tabela de consulta 1)', 'marcada como consulta 1', ['55,00', '52,00', 'Atacado']),
	...precosDaGrade('_consulta2', ' (tabela de consulta 2)', 'marcada como consulta 2', ['64,90', '62,00', 'Cartão']),
	v('grade.custo_medio', 'Custo médio', 'moeda', '27,10', { permissao: '009.11', sql: 'grades.CUSTO_MEDIO (× índice)' }),
	v('grade.ultimo_custo', 'Último custo', 'moeda', '28,30', { permissao: '009.11', sql: 'grades.ULT_CUSTO (× índice)' }),
];
const somente = (lista, chaves) => lista.filter((x) => chaves.includes(x.chave));
const exceto = (lista, chaves) => lista.filter((x) => !chaves.includes(x.chave));
const comDesktop = (lista, codigos) => lista.map(({ desktop, ...x }) => (codigos[x.chave] ? { ...x, desktop: codigos[x.chave] } : x));
const LINHA_MALA = somente(LINHA_PRODUTO, ['linha.quantidade', 'linha.copias', 'linha.dados_adicionais']);
const LINHA_GRADE = comDesktop(LINHA_MALA, { 'linha.copias': 'Z99' });
const DOCUMENTO_GRADE = comDesktop(exceto(DOCUMENTO_PRODUTO, ['documento.complemento', 'documento.lote_montagem']), { 'documento.tipo_pedido': 'TP1–TP5' });

// ---------------------------------------------------------------- série/lote (mala direta de séries/lotes)
const SERIE_LOTE = [
	v('lote.codigo', 'Código da série/lote', 'numero', '88', { desktop: 'B4', sql: 'lotes_series.CODIGO' }),
	v('lote.serie', 'Série', 'codigo', 'S000123', { desktop: 'B5', sql: 'lotes_series.SERIE' }),
	v('lote.lote', 'Lote', 'codigo', 'L2611', { desktop: 'B6', sql: 'lotes_series.LOTE' }),
	v('lote.fornecedor', 'Fornecedor (código / razão social)', 'texto', '45 / Indústria Exemplo S.A.', { desktop: 'B7', sql: 'lotes_series.FORNECEDOR / cad_forn.RAZAO_SOCIAL' }),
	v('lote.fabricacao', 'Data de fabricação', 'data', '15/12/2026', { desktop: 'B8', sql: 'lotes_series.DATA_FABRIC' }),
	v('lote.validade', 'Data de validade', 'data', '30/06/2027', { desktop: 'B9', sql: 'lotes_series.DATA_VALID' }),
];

// ---------------------------------------------------------------- veículo (mala direta de veículos)
const VEICULO = [
	v('veiculo.codigo', 'Código', 'numero', '37', { desktop: 'A0', sql: 'cad_veic.CODIGO' }),
	v('veiculo.placa', 'Placa', 'codigo', 'ABC1D23', { desktop: 'A1', sql: 'cad_veic.PLACA' }),
	v('veiculo.modelo', 'Modelo', 'texto', 'Strada 1.4', { desktop: 'A2', sql: 'cad_mode.DESCRICAO' }),
	v('veiculo.marca', 'Marca', 'texto', 'Fiat', { desktop: 'A3', sql: 'cad_marc.DESCRICAO' }),
	v('veiculo.ano', 'Ano', 'texto', '2024', { desktop: 'A4', sql: 'cad_veic.ANO' }),
	v('veiculo.combustivel', 'Combustível', 'texto', 'BI-COMBUSTÍVEL', { desktop: 'A5', sql: 'cad_veic.COMBUSTIVEL' }),
	v('veiculo.frota', 'Frota', 'texto', 'F-12', { sql: 'cad_veic.FROTA' }),
];

const comGrupo = (grupo, nivel, lista) => lista.map((x) => ({ ...x, grupo, nivel }));

const DESK_CLIENTE_PEDIDO = { codigo: 'A00', nome: 'A01', apelido: 'A02', endereco: 'A03', cidade_uf: 'A04', documento: 'A05', cep: 'A29', telefone: 'A30', residencial: 'A31', celular: 'A32' };
const DESK_DEST = { codigo: 'C0', nome: 'C1', apelido: 'C2', documento: 'C3', ie: 'C4', endereco: 'C5', bairro: 'C6', cep: 'C7', cidade: 'C8', uf: 'D0', pais: 'P0', telefone: 'C9' };
const DESK_CLIENTE_MALA = { codigo: 'A0', nome: 'A1', apelido: 'A2', documento: 'A4', ie: 'A5', bairro: 'A7', cep: 'A8', cidade_uf: 'A9', pais: 'P0', telefone: 'B0' };
const DESK_CLIENTE_VEICULO = { codigo: 'A6', nome: 'A7', apelido: 'A8', documento: 'A9', ie: 'B0', endereco: 'B1', bairro: 'B2', cep: 'B3', cidade_uf: 'B4', telefone: 'B5' };
const ENTREGA_PEDIDO_SQL = { nome: 'cad_orca.NOME_CLIENTE_ENTREGA (ou cad_clie.NOME)', endereco: 'cad_clie.*_E quando o CEP de entrega está preenchido; senão o endereço principal' };
const ENTREGA_NOTA_SQL = { nome: 'cad_nf.NOME_CLIENTE_ENTREGA (ou o destinatário)', endereco: 'cad_nf.*_CLI_FOR quando preenchido; senão cad_clie.*_E (cliente) ou cad_forn (fornecedor)' };

const CATALOGO = {
	PEDIDO: [
		...comGrupo('Pedido', 'documento', PEDIDO),
		...comGrupo('Cliente', 'documento', pessoa('cliente', DESK_CLIENTE_PEDIDO)),
		...comGrupo('Entrega', 'documento', ENTREGA({}, ENTREGA_PEDIDO_SQL)),
		...comGrupo('Item', 'item', ITEM_PEDIDO),
		...comGrupo('Volume', 'volume', VOLUME_PEDIDO),
		...comGrupo('Empresa', 'documento', EMPRESA),
		...comGrupo('Textos digitados', 'extra', EXTRAS),
		...comGrupo('Outros', 'geral', GERAL),
	],
	FATURAMENTO: [
		...comGrupo('Nota fiscal', 'documento', NOTA),
		...comGrupo('Destinatário', 'documento', pessoa('destinatario', DESK_DEST, 'cad_clie / cad_forn')),
		...comGrupo('Entrega', 'documento', ENTREGA({ nome: 'D1', endereco: 'D2', bairro: 'D3', cep: 'D4', cidade: 'D5', uf: 'D6', pais: 'D7' }, ENTREGA_NOTA_SQL)),
		...comGrupo('Transporte', 'documento', TRANSPORTE),
		...comGrupo('Item', 'item', ITEM_NOTA),
		...comGrupo('Volume', 'volume', VOLUME),
		...comGrupo('Empresa (emitente)', 'documento', EMPRESA),
		...comGrupo('Textos digitados', 'extra', EXTRAS),
		...comGrupo('Outros', 'geral', GERAL),
	],
	CAIXA: [
		...comGrupo('Caixa', 'caixa', CAIXA),
		...comGrupo('Pedido', 'documento', PEDIDO),
		...comGrupo('Cliente', 'documento', pessoa('cliente', DESK_CLIENTE_PEDIDO)),
		...comGrupo('Entrega', 'documento', ENTREGA({}, ENTREGA_PEDIDO_SQL)),
		...comGrupo('Volume', 'volume', VOLUME),
		...comGrupo('Empresa', 'documento', EMPRESA),
		...comGrupo('Textos digitados', 'extra', EXTRAS),
		...comGrupo('Outros', 'geral', GERAL),
	],
	CLIENTE: [
		...comGrupo('Cliente', 'documento', [...pessoa('cliente', DESK_CLIENTE_MALA, 'cad_clie (endereço escolhido)'), ...CLIENTE_MALA]
			.map((x) => (x.chave === 'cliente.complemento' ? { ...x, desktop: 'C0' } : x))),
		...comGrupo('Sócio', 'documento', SOCIO),
		...comGrupo('Mala direta', 'documento', MALA),
		...comGrupo('Empresa', 'documento', EMPRESA),
		...comGrupo('Textos digitados', 'extra', EXTRAS),
		...comGrupo('Outros', 'geral', GERAL),
	],
	PRODUTO: [
		...comGrupo('Produto', 'documento', PRODUTO),
		...comGrupo('Linha da tela', 'documento', LINHA_PRODUTO),
		...comGrupo('Documento de origem', 'documento', DOCUMENTO_PRODUTO),
		...comGrupo('Empresa', 'documento', EMPRESA),
		...comGrupo('Textos digitados', 'extra', EXTRAS),
		...comGrupo('Outros', 'geral', GERAL),
	],
	GRADE: [
		...comGrupo('Grade', 'documento', GRADE),
		...comGrupo('Linha da tela', 'documento', LINHA_GRADE),
		...comGrupo('Documento de origem', 'documento', DOCUMENTO_GRADE),
		...comGrupo('Empresa', 'documento', EMPRESA),
		...comGrupo('Textos digitados', 'extra', EXTRAS),
		...comGrupo('Outros', 'geral', GERAL),
	],
	SERIE_LOTE: [
		...comGrupo('Série/lote', 'documento', SERIE_LOTE),
		...comGrupo('Produto', 'documento', PRODUTO),
		...comGrupo('Linha da tela', 'documento', LINHA_MALA),
		...comGrupo('Documento de origem', 'documento', comDesktop(DOCUMENTO_PRODUTO, { 'documento.pedido': 'P1', 'documento.cliente_codigo': 'P2', 'documento.cliente': 'P3' })),
		...comGrupo('Empresa', 'documento', EMPRESA),
		...comGrupo('Textos digitados', 'extra', EXTRAS),
		...comGrupo('Outros', 'geral', GERAL),
	],
	VEICULO: [
		...comGrupo('Veículo', 'documento', VEICULO),
		...comGrupo('Cliente', 'documento', pessoa('cliente', DESK_CLIENTE_VEICULO)),
		...comGrupo('Empresa', 'documento', EMPRESA),
		...comGrupo('Textos digitados', 'extra', EXTRAS),
		...comGrupo('Outros', 'geral', GERAL),
	],
	ENDERECO: [
		...comGrupo('Endereço', 'documento', ENDERECO),
		...comGrupo('Empresa', 'documento', EMPRESA),
		...comGrupo('Textos digitados', 'extra', EXTRAS),
		...comGrupo('Outros', 'geral', GERAL),
	],
	...operacionais.catalogo({ comGrupo, pessoa, ENTREGA, EMPRESA, EXTRAS, GERAL }),
};

const MAPA = Object.fromEntries(Object.entries(CATALOGO).map(([o, lista]) => [o, Object.fromEntries(lista.map((x) => [x.chave, x]))]));

// {grupo.campo} no texto do layout
const RE_VARIAVEL = /\{([a-z_]+\.[a-z0-9_]+)\}/g;

/** Chaves usadas num texto (sem repetir). */
function usadas(texto) {
	const lista = new Set();
	for (const m of String(texto || '').matchAll(RE_VARIAVEL)) lista.add(m[1]);
	return [...lista];
}

/** Troca as variáveis do texto pelos valores (chave sem valor = vazio). */
function aplicar(texto, valores) {
	return String(texto || '').replace(RE_VARIAVEL, (_, chave) => {
		const valor = valores[chave];
		return valor === null || valor === undefined ? '' : String(valor);
	});
}

/** Variável da origem (ou undefined). */
const variavel = (origem, chave) => (MAPA[origem] || {})[chave];

/** Valores de exemplo de uma origem (pré-visualização sem registro). */
function exemplos(origem) {
	return Object.fromEntries((CATALOGO[origem] || []).map((x) => [x.chave, x.exemplo]));
}

/**
 * Catálogo para a tela: grupos com as variáveis; as restritas sem a permissão vêm com `bloqueado` e a mensagem
 * (a tela mostra com cadeado; nunca some — regra do CLAUDE.md). `temPermissao(codigo)` decide.
 */
function paraTela(origem, temPermissao = () => true, mensagemPermissao = (c) => c) {
	const grupos = [];
	for (const x of CATALOGO[origem] || []) {
		let g = grupos.find((y) => y.grupo === x.grupo);
		if (!g) { g = { grupo: x.grupo, variaveis: [] }; grupos.push(g); }
		const { sql, ...publica } = x;
		if (x.permissao && !temPermissao(x.permissao)) { publica.bloqueado = true; publica.mensagem = mensagemPermissao(x.permissao); }
		g.variaveis.push(publica);
	}
	return grupos;
}

module.exports = { ORIGENS, UNIDADES, SETAS, CATALOGO, MAPA, RE_VARIAVEL, usadas, aplicar, variavel, exemplos, paraTela };
