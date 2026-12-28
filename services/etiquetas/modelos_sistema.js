/*
 * Modelos prontos de etiqueta (SISTEMA = 'S'), iguais em todos os clientes. O cliente não altera: usa como estão (pode
 * marcar como padrão, inativar e calibrar o ajuste X/Y) ou copia e ajusta a cópia.
 *
 * A semente SQL (scripts_banco/script_etiquetas.sql, seção "Modelos prontos") é gerada a partir deste arquivo por
 * `node scripts/gerar_semente_etiquetas.js` — ao mudar um modelo aqui, rode o gerador e reaplique o script (o teste
 * test/etiquetas/semente.test.js falha se os dois ficarem diferentes).
 *
 * Mídia principal: rolo dos Correios 106,36 × 138,11 mm (resposta P2 da análise).
 */
const gabaritos = require('./gabaritos');

const t = (id, x, y, largura, altura, texto, o = {}) => ({ id, tipo: 'texto', x, y, largura, altura, texto, fonte: 'sans', tamanho: 9, ajuste: 'quebrar', ...o });
const linha = (id, x, y, largura, altura = 0, espessura = 0.3) => ({ id, tipo: 'linha', x, y, largura, altura, espessura });
const barras = (id, x, y, largura, altura, valor, o = {}) => ({ id, tipo: 'barras', x, y, largura, altura, valor, simbologia: 'code128', mostrar_texto: true, tamanho_texto: 8, ...o });
const ret = (id, x, y, largura, altura, o = {}) => ({ id, tipo: 'retangulo', x, y, largura, altura, espessura: 0.3, ...o });

const B = { negrito: true };
const C = { alinhamento: 'centro' };

// ------------------------------------------------------------------- Correios 106,36 × 138,11: corpo comum
const W = 106.36;
const L = W - 6; // largura útil (3 mm de cada lado)
const remetente = (y) => [
	t('rem_rotulo', 3, y, L, 4, 'REMETENTE', { tamanho: 7, ...B }),
	t('rem_nome', 3, y + 4, L, 4.5, '{empresa.razao_social}', { tamanho: 9, ...B, ajuste: 'cortar' }),
	t('rem_endereco', 3, y + 8.5, L, 4, '{empresa.endereco} - {empresa.bairro}', { tamanho: 8, ajuste: 'cortar' }),
	t('rem_cidade', 3, y + 12.5, L, 4, '{empresa.cep}  {empresa.cidade_uf}   {empresa.telefone}', { tamanho: 8, ajuste: 'cortar' }),
];
const destinatario = () => [
	ret('dest_faixa', 3, 3, L, 8, { preenchido: true }),
	t('dest_rotulo', 3, 3, L, 8, 'DESTINATÁRIO', { tamanho: 11, ...B, ...C, vertical: 'meio', cor: '#FFFFFF' }),
	t('dest_nome', 3, 13, L, 13, '{entrega.nome}', { tamanho: 14, ...B, ajuste: 'reduzir', linhas_max: 2 }),
	t('dest_endereco', 3, 27, L, 10, '{entrega.endereco_completo}', { tamanho: 11, linhas_max: 2 }),
	t('dest_bairro', 3, 37.5, L, 5.5, '{entrega.bairro}', { tamanho: 11, ajuste: 'cortar' }),
	t('dest_cidade', 3, 43, L, 7, '{entrega.cep}   {entrega.cidade_uf}', { tamanho: 13, ...B, ajuste: 'reduzir' }),
	barras('dest_cep', 3, 51, 50, 13, '{entrega.cep}'),
];

const CORREIOS_PEDIDO = {
	chave: 'CORREIOS_PEDIDO', nome: 'Correios 106,36 × 138,11 - pedido (por volume)', origem: 'PEDIDO', unidade: 'VOLUME', gabarito: 'ROLO_CORREIOS_106X138', padrao: true,
	descricao: 'Etiqueta de envio no rolo dos Correios, uma por volume do pedido: destinatário (endereço de entrega), código de barras do CEP e do pedido, volume n/total e remetente.',
	elementos: [
		...destinatario(),
		t('ped_numero', 56, 51, 47.36, 6.5, 'Pedido {pedido.numero}', { tamanho: 13, ...B, alinhamento: 'direita' }),
		t('ped_data', 56, 57.5, 47.36, 5, '{pedido.data}', { tamanho: 9, alinhamento: 'direita' }),
		linha('l1', 3, 66, L),
		barras('ped_barras', 3, 68, 60, 17, '{pedido.numero}', { tamanho_texto: 9 }),
		t('vol_rotulo', 66, 68, 37.36, 4, 'VOLUME', { tamanho: 7, ...B, ...C }),
		t('vol_texto', 66, 72, 37.36, 13, '{volume.texto}', { tamanho: 24, ...B, ...C, vertical: 'meio', ajuste: 'reduzir' }),
		linha('l2', 3, 87, L),
		t('transp', 3, 89, L, 5, 'Transportadora: {pedido.transportadora}', { tamanho: 9, ajuste: 'cortar', ocultar_vazio: true }),
		t('obs', 3, 95, L, 9, '{pedido.observacao_entrega}', { tamanho: 9, linhas_max: 2 }),
		t('extra1', 3, 105, L, 5.5, '{extra.texto1}', { tamanho: 10, ...B, ajuste: 'cortar' }),
		t('extra2', 3, 110.5, L, 5.5, '{extra.texto2}  {extra.texto3}', { tamanho: 9, ajuste: 'cortar' }),
		linha('l3', 3, 117, L),
		...remetente(118),
		t('emissao', 3, 135, L, 3, 'Emitida em {geral.data} {geral.hora}', { tamanho: 6, alinhamento: 'direita' }),
	],
};

const CORREIOS_FATURAMENTO = {
	chave: 'CORREIOS_FATURAMENTO', nome: 'Correios 106,36 × 138,11 - faturamento (por volume)', origem: 'FATURAMENTO', unidade: 'VOLUME', gabarito: 'ROLO_CORREIOS_106X138', padrao: false,
	descricao: 'Etiqueta de envio no rolo dos Correios, uma por volume da nota: destinatário (endereço de entrega da nota), CEP, nota e série, peso por volume, código de rastreamento e remetente.',
	elementos: [
		...destinatario(),
		t('nf_numero', 56, 51, 47.36, 6.5, 'NF {nota.serie_numero}', { tamanho: 13, ...B, alinhamento: 'direita' }),
		t('nf_peso', 56, 57.5, 47.36, 5, 'Peso: {nota.peso_por_volume} kg', { tamanho: 9, alinhamento: 'direita' }),
		linha('l1', 3, 66, L),
		t('rastreio_rotulo', 3, 67, 60, 3.5, 'RASTREAMENTO', { tamanho: 6.5, ...B }),
		barras('rastreio', 3, 70.5, 60, 15, '{nota.rastreio}', { tamanho_texto: 9 }),
		t('vol_rotulo', 66, 68, 37.36, 4, 'VOLUME', { tamanho: 7, ...B, ...C }),
		t('vol_texto', 66, 72, 37.36, 13, '{volume.texto}', { tamanho: 24, ...B, ...C, vertical: 'meio', ajuste: 'reduzir' }),
		linha('l2', 3, 87, L),
		t('transp', 3, 89, L, 5, 'Transportadora: {transporte.transportadora}', { tamanho: 9, ajuste: 'cortar', ocultar_vazio: true }),
		t('pedido', 3, 94.5, L, 5, 'Pedido: {nota.pedido}   Espécie: {nota.especie}', { tamanho: 9, ajuste: 'cortar' }),
		t('extra1', 3, 100, L, 5.5, '{extra.texto1}', { tamanho: 10, ...B, ajuste: 'cortar' }),
		t('extra2', 3, 105.5, L, 11, '{extra.texto2}  {extra.texto3}', { tamanho: 9, linhas_max: 2 }),
		linha('l3', 3, 117, L),
		...remetente(118),
		t('emissao', 3, 135, L, 3, 'Emitida em {geral.data} {geral.hora}', { tamanho: 6, alinhamento: 'direita' }),
	],
};

// ------------------------------------------------------------------- DANFE simplificado – etiqueta (NT 2020.004)
// Campos da NT 2020.004 (mesmos do DANFE_SIMPLIFICADO_ETIQUETA_NT2020.004_Xkey.fr3 do desktop): chave de acesso em
// código de barras CODE-128C e numérica, protocolo de autorização (ou contingência), emitente (razão social, CNPJ, IE,
// UF), número, série, data de emissão, tipo de operação, destinatário (nome, CPF/CNPJ, IE, UF e endereço) e o valor
// total; mais volume, peso, pedido e transportadora como no modelo do desktop.
const DANFE = {
	chave: 'DANFE_SIMPLIFICADO_ETIQUETA', nome: 'DANFE simplificado - etiqueta (NT 2020.004)', origem: 'FATURAMENTO', unidade: 'VOLUME', gabarito: 'ROLO_CORREIOS_106X138', padrao: true,
	descricao: 'DANFE simplificado em etiqueta (Nota Técnica 2020.004), uma por volume da nota, no rolo dos Correios. Só para NF-e autorizada. Em homologação sai o aviso "sem valor fiscal".',
	elementos: [
		t('titulo', 3, 2, L, 6, 'DANFE SIMPLIFICADO - ETIQUETA', { tamanho: 11, ...B, ...C }),
		t('chave_rotulo', 3, 8.5, L, 3.5, 'CHAVE DE ACESSO', { tamanho: 7, ...B, ...C }),
		barras('chave_barras', 5, 12, W - 10, 13, '{nota.chave}', { mostrar_texto: false }),
		t('chave_numero', 3, 25.5, L, 4, '{nota.chave_formatada}', { tamanho: 8, ...C, fonte: 'mono', ajuste: 'reduzir' }),
		t('ambiente', 3, 30, L, 4, '{nota.aviso_ambiente}', { tamanho: 8, ...B, ...C, ajuste: 'reduzir' }),
		t('protocolo', 3, 34, L, 4, '{nota.autorizacao}', { tamanho: 8, ...C, ajuste: 'reduzir' }),
		linha('l1', 3, 39, L),
		t('emit_rotulo', 3, 40, L, 3.5, 'EMITENTE', { tamanho: 7, ...B }),
		t('emit_nome', 3, 43.5, L, 4.5, '{empresa.razao_social}', { tamanho: 9, ...B, ajuste: 'reduzir' }),
		t('emit_doc', 3, 48, L, 4, 'CNPJ: {empresa.cnpj}   IE: {empresa.ie}   UF: {empresa.uf}', { tamanho: 8, ajuste: 'reduzir' }),
		linha('l2', 3, 53, L),
		t('num_rotulo', 3, 54, 33, 3.5, 'NÚMERO / SÉRIE', { tamanho: 6.5, ...B }),
		t('num_valor', 3, 58, 33, 5, '{nota.numero_formatado}', { tamanho: 10, ...B, ajuste: 'reduzir' }),
		t('serie_valor', 3, 63, 33, 4.5, 'Série {nota.serie}', { tamanho: 9 }),
		t('emissao_rotulo', 37, 54, 33, 3.5, 'DATA DE EMISSÃO', { tamanho: 6.5, ...B }),
		t('emissao_valor', 37, 58, 33, 5, '{nota.emissao}', { tamanho: 10, ...B }),
		t('tipo_rotulo', 71, 54, 32.36, 3.5, 'TIPO DE OPERAÇÃO', { tamanho: 6.5, ...B }),
		t('tipo_valor', 71, 58, 32.36, 5, '{nota.tipo_operacao} - {nota.tipo_operacao_texto}', { tamanho: 10, ...B }),
		t('tipo_legenda', 71, 63, 32.36, 4.5, '0 - Entrada / 1 - Saída', { tamanho: 6 }),
		linha('l3', 3, 68.5, L),
		t('dest_rotulo', 3, 69.5, L, 3.5, 'DESTINATÁRIO', { tamanho: 7, ...B }),
		t('dest_nome', 3, 73, L, 8.5, '{destinatario.nome}', { tamanho: 9, ...B, ajuste: 'reduzir', linhas_max: 2 }),
		t('dest_doc', 3, 82, L, 4, 'CPF/CNPJ: {destinatario.documento}   IE/RG: {destinatario.ie_rg}   UF: {destinatario.uf}', { tamanho: 8, ajuste: 'reduzir' }),
		t('dest_endereco', 3, 86.5, L, 8, '{destinatario.endereco_completo} - {destinatario.bairro} - {destinatario.cidade_uf} - CEP {destinatario.cep}', { tamanho: 7.5, linhas_max: 2 }),
		linha('l4', 3, 95, L),
		t('valor', 3, 96, L, 5, 'VALOR TOTAL DA NF-e: R$ {nota.valor_total}', { tamanho: 10, ...B }),
		t('volume', 3, 101.5, L, 4.5, 'Pedido: {nota.pedido}    Volume: {volume.texto}    Peso bruto (kg): {nota.peso_bruto}', { tamanho: 8, ajuste: 'reduzir' }),
		t('transp', 3, 106, L, 8, 'Espécie: {nota.especie}    Transportadora: {transporte.transportadora}', { tamanho: 8, linhas_max: 2 }),
		t('extra1', 3, 115, L, 4.5, '{extra.texto1}', { tamanho: 9, ...B, ajuste: 'cortar' }),
		t('extra2', 3, 119.5, L, 9, '{extra.texto2}  {extra.texto3}', { tamanho: 8, linhas_max: 2 }),
		t('rodape', 3, 134.5, L, 3, 'Emitida em {geral.data} {geral.hora} - MaestriaTech', { tamanho: 6, alinhamento: 'direita' }),
	],
};

// ------------------------------------------------------------------- Caixa da separação (rolo 100 × 70)
const CAIXA = {
	chave: 'CAIXA_SEPARACAO', nome: 'Caixa da separação 100 × 70', origem: 'CAIXA', unidade: 'VOLUME', gabarito: 'ROLO_100X70', padrao: true,
	descricao: 'Uma etiqueta por caixa separada do pedido (ainda não faturada): pedido, cliente, caixa n/total, código de barras da caixa e peso.',
	elementos: [
		t('pedido', 3, 3, 60, 7, 'Pedido {pedido.numero}', { tamanho: 16, ...B }),
		t('cliente', 3, 11, 58, 9, '{cliente.nome}', { tamanho: 10, ...B, ajuste: 'reduzir', linhas_max: 2 }),
		t('cidade', 3, 20.5, 58, 4.5, '{entrega.cidade_uf}', { tamanho: 9, ajuste: 'cortar' }),
		t('caixa_rotulo', 63, 2, 34, 3.5, 'CAIXA', { tamanho: 7, ...B, ...C }),
		t('caixa_texto', 63, 5.5, 34, 18, '{caixa.texto}', { tamanho: 26, ...B, ...C, vertical: 'meio', ajuste: 'reduzir' }),
		linha('l1', 3, 26, 94),
		barras('caixa_barras', 3, 28, 94, 22, '{caixa.codigo_barras}', { tamanho_texto: 9 }),
		t('peso', 3, 52, 94, 4.5, 'Peso: {caixa.peso} kg    Quantidade: {caixa.quantidade}', { tamanho: 9, ajuste: 'cortar' }),
		t('transp', 3, 57, 94, 4, 'Transportadora: {pedido.transportadora}', { tamanho: 8, ajuste: 'cortar', ocultar_vazio: true }),
		t('rodape', 3, 62, 94, 4, '{empresa.fantasia} - {geral.data}', { tamanho: 7, ajuste: 'cortar' }),
	],
};

// ------------------------------------------------------------------- Item do pedido (rolo 100 × 50)
const ITEM_PEDIDO = {
	chave: 'ITEM_PEDIDO_100X50', nome: 'Item do pedido 100 × 50', origem: 'PEDIDO', unidade: 'ITEM', gabarito: 'ROLO_100X50', padrao: false,
	descricao: 'Uma etiqueta por item do pedido (× cópias): descrição, código, referência, quantidade, local no setor, código de barras do produto e o pedido.',
	elementos: [
		t('descricao', 3, 2, 94, 10, '{item.descricao}', { tamanho: 12, ...B, ajuste: 'reduzir', linhas_max: 2 }),
		t('codigos', 3, 13, 94, 4.5, 'Cód. {item.codigo}   Ref. {item.referencia}', { tamanho: 9, ajuste: 'cortar' }),
		t('quantidade', 3, 18, 45, 4.5, 'Qtde: {item.quantidade} {item.unidade}', { tamanho: 9, ajuste: 'cortar' }),
		t('local', 50, 18, 47, 4.5, 'Local: {item.local}', { tamanho: 9, ajuste: 'cortar', ocultar_vazio: true }),
		barras('barras', 3, 23, 60, 16, '{item.codigo_barras}'),
		t('pedido', 66, 23, 31, 16, 'Pedido {pedido.numero}\n{volume.texto}', { tamanho: 10, ...B, ...C, vertical: 'meio' }),
		t('cliente', 3, 41, 94, 4, '{cliente.nome}', { tamanho: 8, ajuste: 'cortar' }),
		t('data', 3, 45.5, 94, 3, '{geral.data}', { tamanho: 6, alinhamento: 'direita' }),
	],
};

// ------------------------------------------------------------------- Despacho do item (rolo 100 × 50)
// "Imprimir etiquetas de despacho" do menu do orçamento no desktop (ORCAMENTOS.pas): cliente, cidade/UF, modelo
// (código/descrição do produto), quantidade, a primeira característica do produto e o campo "Responsável".
const DESPACHO_ITEM = {
	chave: 'DESPACHO_ITEM_100X50', nome: 'Despacho do item 100 × 50', origem: 'PEDIDO', unidade: 'ITEM', gabarito: 'ROLO_100X50', padrao: false,
	descricao: 'Etiqueta de despacho por item do pedido (× cópias = etiquetas por produto), como a do MaestriaTech desktop: cliente, cidade/UF, modelo (código/descrição), quantidade, característica do produto e o campo para o responsável.',
	elementos: [
		t('cliente', 3, 2, 94, 6, 'Cliente: {cliente.nome}', { tamanho: 11, ...B, ajuste: 'reduzir', linhas_max: 1 }),
		t('cidade', 3, 9, 94, 5, 'Cidade: {cliente.cidade}   UF: {cliente.uf}', { tamanho: 10, ajuste: 'cortar' }),
		linha('l1', 3, 15.5, 94),
		t('modelo_rotulo', 3, 17, 94, 4, 'Modelo:', { tamanho: 8 }),
		t('modelo', 3, 21, 94, 10, '{item.codigo}/{item.descricao}', { tamanho: 12, ...B, ajuste: 'reduzir', linhas_max: 2 }),
		t('quantidade', 3, 33, 40, 5, 'Qtde.: {item.quantidade} {item.unidade}', { tamanho: 10, ...B, ajuste: 'cortar' }),
		t('caracteristica', 45, 33, 52, 5, '{item.caracteristica}', { tamanho: 10, ajuste: 'reduzir', linhas_max: 1, ocultar_vazio: true }),
		t('responsavel', 3, 41, 70, 5, 'Responsável: ____________________', { tamanho: 9, ajuste: 'cortar' }),
		t('pedido', 74, 41, 23, 5, 'Nº {pedido.numero}', { tamanho: 9, alinhamento: 'direita' }),
	],
};

// ------------------------------------------------------------------- Endereçamento em folha Pimaco 6183 (pedido)
const ENDERECO_6183 = {
	chave: 'ENDERECO_PEDIDO_PIMACO_6183', nome: 'Endereçamento do pedido - Pimaco 6183', origem: 'PEDIDO', unidade: 'DOCUMENTO', gabarito: 'PIMACO_6183', padrao: false,
	descricao: 'Etiqueta de endereçamento em folha Carta Pimaco 6183 (10 por folha), uma por pedido: nome e endereço de entrega.',
	elementos: [
		t('nome', 4, 3, 93.6, 10, '{entrega.nome}', { tamanho: 11, ...B, ajuste: 'reduzir', linhas_max: 2 }),
		t('endereco', 4, 14, 93.6, 9, '{entrega.endereco_completo}', { tamanho: 9, linhas_max: 2 }),
		t('bairro', 4, 24, 93.6, 4.5, '{entrega.bairro}', { tamanho: 9, ajuste: 'cortar' }),
		t('cidade', 4, 29, 93.6, 5, '{entrega.cep}  {entrega.cidade_uf}', { tamanho: 10, ...B, ajuste: 'cortar' }),
		t('pedido', 4, 36, 93.6, 4, 'Pedido {pedido.numero}', { tamanho: 8 }),
		t('empresa', 4, 41, 93.6, 4, '{empresa.fantasia}', { tamanho: 7, ajuste: 'cortar' }),
	],
};

// ------------------------------------------------------------------- Endereço do estoque (rolo 100 × 50)
// Decisão 14 do endereçamento (docs/enderecamento/decisoes.md): nome grande, área/setor, setor de estoque, seta e o QR
// Code com o código do endereço (o aplicativo lê o código exato).
const ENDERECO_ESTOQUE = {
	chave: 'ENDERECO_ESTOQUE_100X50', nome: 'Endereço do estoque 100 × 50', origem: 'ENDERECO', unidade: 'DOCUMENTO', gabarito: 'ROLO_100X50', padrao: true,
	descricao: 'Uma etiqueta por endereço do estoque: nome em destaque, área e setor de endereçamento, setor de estoque, seta de direção e o QR Code com o código do endereço (lido pelo aplicativo).',
	elementos: [
		t('nome', 3, 2, 64, 19, '{endereco.nome}', { tamanho: 40, ...B, vertical: 'meio', ajuste: 'reduzir', linhas_max: 1 }),
		linha('l1', 3, 22, 64),
		t('area_setor', 3, 23.5, 64, 6, '{endereco.area_setor}', { tamanho: 11, ...B, ajuste: 'reduzir', linhas_max: 1 }),
		t('setor_estoque', 3, 30, 64, 4.5, 'Setor de estoque: {endereco.setor_estoque}', { tamanho: 9, ajuste: 'cortar', ocultar_vazio: true }),
		{ id: 'seta', tipo: 'seta', x: 3, y: 36, largura: 12, altura: 12, valor: '{endereco.seta_codigo}' },
		t('empresa', 17, 41, 50, 4, '{endereco.empresa}', { tamanho: 8, ajuste: 'cortar' }),
		{ id: 'qr', tipo: 'qrcode', x: 70, y: 3, largura: 27, altura: 27, valor: '{endereco.codigo}', correcao: 'M' },
		t('codigo', 70, 31, 27, 5, 'Cód. {endereco.codigo}', { tamanho: 9, ...C }),
	],
};

// ------------------------------------------------------------------- Mala direta de clientes (folha Pimaco 6180)
// Utilitários > Etiquetas > 086 - Clientes (TForm_EtiqClientes): nome, endereço escolhido na geração e os dados adicionais 1.
const MALA_DIRETA_6180 = {
	chave: 'MALA_DIRETA_PIMACO_6180', nome: 'Mala direta - Pimaco 6180', origem: 'CLIENTE', unidade: 'DOCUMENTO', gabarito: 'PIMACO_6180', padrao: true,
	descricao: 'Mala direta em folha Carta Pimaco 6180 (30 por folha), uma por cliente ou sócio: nome, endereço, bairro, CEP, cidade e os dados adicionais 1 digitados na tela.',
	elementos: [
		t('nome', 2.5, 1.6, 61.7, 5, '{cliente.nome}', { tamanho: 9, ...B, ajuste: 'reduzir', linhas_max: 1 }),
		t('endereco', 2.5, 6.8, 61.7, 4, '{cliente.endereco_completo}', { tamanho: 7.5, ajuste: 'cortar' }),
		t('bairro', 2.5, 10.9, 61.7, 4, '{cliente.bairro}', { tamanho: 7.5, ajuste: 'cortar' }),
		t('cidade', 2.5, 15, 61.7, 4.4, '{cliente.cep}  {cliente.cidade_uf}', { tamanho: 8, ...B, ajuste: 'cortar' }),
		t('dados', 2.5, 19.6, 61.7, 3.8, '{mala.dados1}', { tamanho: 6.5, ajuste: 'cortar', ocultar_vazio: true }),
	],
};

// ------------------------------------------------------------------- Mala direta de produtos: Pimaco 6180 (66,7 × 25,4 mm)
// Etiqueta de gôndola/prateleira: descrição, código de barras do fabricante (some quando o produto não tem), preço
// vigente (a promoção válida ou o preço da tabela da linha), código e unidade, e os dados adicionais da linha.
const PRODUTO_6180 = {
	chave: 'PRODUTO_PIMACO_6180', nome: 'Produto com preço - Pimaco 6180', origem: 'PRODUTO', unidade: 'DOCUMENTO', gabarito: 'PIMACO_6180', padrao: true,
	descricao: 'Etiqueta de produto em folha Carta Pimaco 6180 (30 por folha), uma por cópia de cada linha: descrição, código de barras, preço vigente, código, unidade e os dados adicionais.',
	elementos: [
		t('descricao', 2.5, 1.5, 61.7, 7.4, '{produto.descricao}', { tamanho: 8, ...B, ajuste: 'reduzir', linhas_max: 2 }),
		barras('barras', 2.5, 9.4, 37, 11.2, '{produto.codigo_barras}', { tamanho_texto: 6 }),
		t('preco', 40.5, 9.4, 23.7, 7.2, 'R$ {produto.preco_vigente}', { tamanho: 13, ...B, alinhamento: 'direita', vertical: 'meio', ajuste: 'reduzir', linhas_max: 1 }),
		t('codigo', 40.5, 16.8, 23.7, 3.6, 'Cód. {produto.codigo}  {produto.unidade}', { tamanho: 6, alinhamento: 'direita', ajuste: 'cortar' }),
		t('dados', 2.5, 21, 61.7, 3.2, '{linha.dados_adicionais}', { tamanho: 6, ajuste: 'cortar', ocultar_vazio: true }),
	],
};

// ------------------------------------------------------------------- Malas diretas de grades, séries/lotes e veículos: Pimaco 6180
const GRADE_6180 = {
	chave: 'GRADE_PIMACO_6180', nome: 'Grade com preço - Pimaco 6180', origem: 'GRADE', unidade: 'DOCUMENTO', gabarito: 'PIMACO_6180', padrao: true,
	descricao: 'Etiqueta de grade em folha Carta Pimaco 6180 (30 por folha), uma por cópia de cada linha: descrição, referência, marca, preço vigente da tabela padrão, código e os dados adicionais.',
	elementos: [
		t('descricao', 2.5, 1.5, 61.7, 7.4, '{grade.descricao}', { tamanho: 8, ...B, ajuste: 'reduzir', linhas_max: 2 }),
		t('referencia', 2.5, 9.6, 36, 4, 'Ref. {grade.referencia}', { tamanho: 7, ajuste: 'cortar', ocultar_vazio: true }),
		t('marca', 2.5, 13.8, 36, 3.6, '{grade.marca}', { tamanho: 6.5, ajuste: 'cortar', ocultar_vazio: true }),
		t('codigo', 2.5, 17.4, 36, 3.4, 'Cód. {grade.codigo}', { tamanho: 6, ajuste: 'cortar' }),
		t('preco', 39.5, 9.4, 24.7, 9, 'R$ {grade.preco_vigente}', { tamanho: 14, ...B, alinhamento: 'direita', vertical: 'meio', ajuste: 'reduzir', linhas_max: 1 }),
		t('dados', 2.5, 21, 61.7, 3.2, '{linha.dados_adicionais}', { tamanho: 6, ajuste: 'cortar', ocultar_vazio: true }),
	],
};
const SERIE_LOTE_6180 = {
	chave: 'SERIE_LOTE_PIMACO_6180', nome: 'Série/lote - Pimaco 6180', origem: 'SERIE_LOTE', unidade: 'DOCUMENTO', gabarito: 'PIMACO_6180', padrao: true,
	descricao: 'Etiqueta de série/lote em folha Carta Pimaco 6180 (30 por folha), uma por cópia de cada linha: produto, código de barras da série, série, lote, fabricação e validade.',
	elementos: [
		t('descricao', 2.5, 1.5, 61.7, 5.6, '{produto.codigo} - {produto.descricao}', { tamanho: 7.5, ...B, ajuste: 'reduzir', linhas_max: 2 }),
		barras('barras', 2.5, 7.6, 61.7, 7.4, '{lote.serie}', { mostrar_texto: false }),
		t('serie', 2.5, 15.4, 30.5, 3.8, 'Série: {lote.serie}', { tamanho: 7, ...B, ajuste: 'reduzir', linhas_max: 1 }),
		t('lote', 33.7, 15.4, 30.5, 3.8, 'Lote: {lote.lote}', { tamanho: 7, ...B, ajuste: 'reduzir', linhas_max: 1 }),
		t('fabricacao', 2.5, 19.6, 30.5, 3.6, 'Fab.: {lote.fabricacao}', { tamanho: 6.5, ajuste: 'cortar' }),
		t('validade', 33.7, 19.6, 30.5, 3.6, 'Val.: {lote.validade}', { tamanho: 6.5, ajuste: 'cortar' }),
	],
};
const VEICULO_6180 = {
	chave: 'VEICULO_PIMACO_6180', nome: 'Veículo e cliente - Pimaco 6180', origem: 'VEICULO', unidade: 'DOCUMENTO', gabarito: 'PIMACO_6180', padrao: true,
	descricao: 'Etiqueta de veículo em folha Carta Pimaco 6180 (30 por folha), uma por cópia: placa, marca, modelo e ano, nome e endereço do cliente.',
	elementos: [
		t('placa', 2.5, 1.5, 20, 5, '{veiculo.placa}', { tamanho: 10, ...B, ajuste: 'reduzir', linhas_max: 1 }),
		t('modelo', 23, 1.5, 41.2, 5, '{veiculo.marca} {veiculo.modelo} {veiculo.ano}', { tamanho: 7, alinhamento: 'direita', vertical: 'meio', ajuste: 'reduzir', linhas_max: 1 }),
		t('nome', 2.5, 7, 61.7, 4.4, '{cliente.nome}', { tamanho: 8, ...B, ajuste: 'reduzir', linhas_max: 1 }),
		t('endereco', 2.5, 11.6, 61.7, 3.8, '{cliente.endereco_completo}', { tamanho: 7, ajuste: 'cortar' }),
		t('bairro', 2.5, 15.5, 61.7, 3.8, '{cliente.bairro}', { tamanho: 7, ajuste: 'cortar' }),
		t('cidade', 2.5, 19.4, 61.7, 4, '{cliente.cep}  {cliente.cidade_uf}', { tamanho: 7.5, ...B, ajuste: 'cortar' }),
	],
};

// ------------------------------------------------------------------- OS, recebimento e produção (services/etiquetas/dados_operacionais.js)
const OS_100X70 = {
	chave: 'ORDEM_SERVICO_100X70', nome: 'Ordem de serviço 100 × 70', origem: 'ORDEM_SERVICO', unidade: 'DOCUMENTO', gabarito: 'ROLO_100X70', padrao: true,
	descricao: 'Etiqueta para prender no equipamento, uma por ordem de serviço: número e código de barras da OS, cliente, telefone, equipamento, série, acessórios, defeito, técnico e previsão.',
	elementos: [
		t('numero', 3, 2, 42, 9, 'OS {os.numero}', { tamanho: 18, ...B, ajuste: 'reduzir', linhas_max: 1 }),
		t('tipo', 3, 11, 42, 4, '{os.tipo}', { tamanho: 8, ajuste: 'cortar', ocultar_vazio: true }),
		barras('barras', 47, 2, 50, 13, '{os.numero}', { mostrar_texto: false }),
		linha('l1', 3, 16.5, 94),
		t('cliente', 3, 17.5, 94, 5.5, '{cliente.nome}', { tamanho: 11, ...B, ajuste: 'reduzir', linhas_max: 1 }),
		t('contato', 3, 23, 94, 4, 'Tel. {cliente.telefone}  {cliente.celular}', { tamanho: 8, ajuste: 'cortar' }),
		linha('l2', 3, 28, 94),
		t('equipamento', 3, 29, 94, 5, '{equipamento.descricao}', { tamanho: 10, ...B, ajuste: 'reduzir', linhas_max: 1, ocultar_vazio: true }),
		t('marca', 3, 34.5, 46, 4, 'Marca/modelo: {equipamento.marca} {equipamento.modelo}', { tamanho: 8, ajuste: 'cortar' }),
		t('serie', 51, 34.5, 46, 4, 'Série: {equipamento.serie}', { tamanho: 8, ajuste: 'cortar' }),
		t('acessorio', 3, 39, 94, 4, 'Acessórios: {equipamento.acessorio}', { tamanho: 8, ajuste: 'cortar', ocultar_vazio: true }),
		t('defeito', 3, 43.5, 94, 10, 'Defeito: {equipamento.defeito}', { tamanho: 8, linhas_max: 2 }),
		linha('l3', 3, 55, 94),
		t('entrada', 3, 56, 46, 4, 'Entrada: {os.data}', { tamanho: 8, ajuste: 'cortar' }),
		t('previsao', 51, 56, 46, 4, 'Previsão: {os.previsao}', { tamanho: 8, ...B, ajuste: 'cortar' }),
		t('tecnico', 3, 60.5, 94, 4, 'Técnico: {os.tecnico}', { tamanho: 8, ajuste: 'cortar' }),
		t('rodape', 3, 65, 94, 3.5, '{empresa.fantasia} - {empresa.telefone}', { tamanho: 6.5, ajuste: 'cortar' }),
	],
};
const RECEBIMENTO_6180 = {
	chave: 'RECEBIMENTO_PIMACO_6180', nome: 'Recebimento (cobrança) - Pimaco 6180', origem: 'RECEBIMENTO', unidade: 'DOCUMENTO', gabarito: 'PIMACO_6180', padrao: true,
	descricao: 'Etiqueta em folha Carta Pimaco 6180 (30 por folha), uma por título a receber: cliente, endereço de cobrança, documento, vencimento e valor.',
	elementos: [
		t('nome', 2.5, 1.5, 61.7, 4.6, '{cliente.nome}', { tamanho: 8.5, ...B, ajuste: 'reduzir', linhas_max: 1 }),
		t('endereco', 2.5, 6.3, 61.7, 3.8, '{cobranca.endereco_completo}', { tamanho: 7, ajuste: 'cortar' }),
		t('bairro', 2.5, 10.1, 61.7, 3.8, '{cobranca.bairro}', { tamanho: 7, ajuste: 'cortar' }),
		t('cidade', 2.5, 13.9, 61.7, 4, '{cobranca.cep}  {cobranca.cidade_uf}', { tamanho: 7.5, ...B, ajuste: 'cortar' }),
		t('titulo', 2.5, 19.4, 61.7, 3.8, 'Doc. {titulo.documento}   Venc. {titulo.vencimento}   R$ {titulo.valor}', { tamanho: 6.5, ajuste: 'reduzir', linhas_max: 1 }),
	],
};
const operacao100x50 = (extra) => ({ unidade: 'DOCUMENTO', gabarito: 'ROLO_100X50', padrao: true, ...extra });
const ENTRADA_100X50 = operacao100x50({
	chave: 'ENTRADA_OPERACAO_100X50', nome: 'Entrada da operação 100 × 50', origem: 'ENTRADA',
	descricao: 'Uma etiqueta por entrada da operação de produção: produto, ordem, operação, quantidade, data e hora, fornecedor e o código de barras da entrada (lido no apontamento).',
	elementos: [
		t('produto', 3, 2, 94, 9, '{produto.codigo} - {produto.descricao}', { tamanho: 10, ...B, ajuste: 'reduzir', linhas_max: 2 }),
		t('ordem', 3, 12, 40, 5, 'OP {operacao.producao}', { tamanho: 11, ...B, ajuste: 'cortar' }),
		t('quantidade', 45, 12, 52, 5, 'Entrada: {entrada.quantidade} {produto.unidade}', { tamanho: 11, ...B, alinhamento: 'direita', ajuste: 'reduzir', linhas_max: 1 }),
		t('operacao', 3, 18, 94, 4, 'Operação: {operacao.prioridade}. {operacao.descricao}', { tamanho: 8, ajuste: 'cortar' }),
		barras('barras', 3, 23, 94, 15, '{entrada.codigo_barras}'),
		t('data', 3, 40, 40, 4, '{entrada.data} {entrada.hora}', { tamanho: 8 }),
		t('celula', 45, 40, 52, 4, '{operacao.celula}', { tamanho: 8, alinhamento: 'direita', ajuste: 'cortar', ocultar_vazio: true }),
		t('fornecedor', 3, 44.5, 94, 3.8, 'Fornecedor: {entrada.fornecedor}', { tamanho: 7, ajuste: 'cortar', ocultar_vazio: true }),
	],
});
const APONTAMENTO_100X50 = operacao100x50({
	chave: 'APONTAMENTO_OPERACAO_100X50', nome: 'Apontamento da operação 100 × 50', origem: 'APONTAMENTO',
	descricao: 'Uma etiqueta por apontamento da operação de produção: produto, ordem, operação, produzido e perdido, início e término e o código de barras do apontamento.',
	elementos: [
		t('produto', 3, 2, 94, 9, '{produto.codigo} - {produto.descricao}', { tamanho: 10, ...B, ajuste: 'reduzir', linhas_max: 2 }),
		t('ordem', 3, 12, 40, 5, 'OP {operacao.producao}', { tamanho: 11, ...B, ajuste: 'cortar' }),
		t('quantidade', 45, 12, 52, 5, 'Produzido: {apontamento.produzido} {produto.unidade}', { tamanho: 11, ...B, alinhamento: 'direita', ajuste: 'reduzir', linhas_max: 1 }),
		t('operacao', 3, 18, 62, 4, 'Operação: {operacao.prioridade}. {operacao.descricao}', { tamanho: 8, ajuste: 'cortar' }),
		t('perdido', 66, 18, 31, 4, 'Perdido: {apontamento.perdido}', { tamanho: 8, alinhamento: 'direita', ajuste: 'cortar' }),
		barras('barras', 3, 23, 94, 15, '{apontamento.codigo_barras}'),
		t('periodo', 3, 40, 94, 4, 'Início: {apontamento.inicio} {apontamento.inicio_hora}   Término: {apontamento.fim} {apontamento.fim_hora}', { tamanho: 8, ajuste: 'cortar' }),
		t('celula', 3, 44.5, 94, 3.8, '{operacao.celula}  {operacao.recurso}', { tamanho: 7, ajuste: 'cortar' }),
	],
});
const ORDEM_PRODUCAO_100X50 = operacao100x50({
	chave: 'ORDEM_PRODUCAO_100X50', nome: 'Ordem de produção 100 × 50', origem: 'ORDEM_PRODUCAO',
	descricao: 'Uma etiqueta por ordem de produção (× cópias): produto, referência, quantidade, lote de produção, lote/série, início e o código de barras com o número da ordem.',
	elementos: [
		t('produto', 3, 2, 94, 9, '{produto.descricao}', { tamanho: 11, ...B, ajuste: 'reduzir', linhas_max: 2 }),
		t('codigos', 3, 11.5, 60, 4, 'Cód. {produto.codigo}   Ref. {produto.referencia}', { tamanho: 8, ajuste: 'cortar' }),
		t('ordem', 64, 11.5, 33, 5, 'OP {ordem.numero}', { tamanho: 11, ...B, alinhamento: 'direita', ajuste: 'reduzir', linhas_max: 1 }),
		t('quantidade', 3, 16.5, 45, 4.5, 'Quantidade: {ordem.quantidade} {produto.unidade}', { tamanho: 9, ...B, ajuste: 'cortar' }),
		t('lote_producao', 50, 17, 47, 4, 'Lote de produção: {ordem.lote_producao}', { tamanho: 8, alinhamento: 'direita', ajuste: 'cortar', ocultar_vazio: true }),
		barras('barras', 3, 22, 94, 15, '{ordem.numero}'),
		t('lote', 3, 39, 45, 4, 'Lote/série: {ordem.serie_lote}', { tamanho: 8, ajuste: 'cortar', ocultar_vazio: true }),
		t('datas', 50, 39, 47, 4, 'Início: {ordem.inicio}', { tamanho: 8, alinhamento: 'direita', ajuste: 'cortar' }),
		t('rodape', 3, 44, 94, 3.8, '{empresa.fantasia}', { tamanho: 7, ajuste: 'cortar' }),
	],
});

const MODELOS = [CORREIOS_PEDIDO, CORREIOS_FATURAMENTO, DANFE, CAIXA, ITEM_PEDIDO, DESPACHO_ITEM, ENDERECO_6183, ENDERECO_ESTOQUE, MALA_DIRETA_6180, PRODUTO_6180, GRADE_6180, SERIE_LOTE_6180, VEICULO_6180,
	OS_100X70, RECEBIMENTO_6180, ENTRADA_100X50, APONTAMENTO_100X50, ORDEM_PRODUCAO_100X50].map((m) => ({
	...m,
	midia: gabaritos.midia(m.gabarito),
	layout: { versao: 1, elementos: m.elementos },
}));

module.exports = { MODELOS };
