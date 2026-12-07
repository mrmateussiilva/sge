from django.db import migrations, models


def seed_stock_reminder_event(apps, schema_editor):
    NotificationEventConfig = apps.get_model('notifications', 'NotificationEventConfig')
    NotificationEventConfig.objects.update_or_create(
        event='stock.reminder',
        defaults={
            'description': 'Lembrete de estoque baixo com sugestão de compra',
            'enabled': True,
            'audience': 'purchasing',
        },
    )


def unseed_stock_reminder_event(apps, schema_editor):
    NotificationEventConfig = apps.get_model('notifications', 'NotificationEventConfig')
    NotificationEventConfig.objects.filter(event='stock.reminder').delete()


class Migration(migrations.Migration):
    dependencies = [
        ('notifications', '0003_seed_nfe_received_event'),
    ]

    operations = [
        migrations.CreateModel(
            name='StockAlertState',
            fields=[
                ('id', models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name='ID')),
                ('product_id', models.IntegerField(unique=True)),
                ('status', models.CharField(max_length=20)),
                ('last_sent_at', models.DateTimeField()),
            ],
            options={
                'verbose_name': 'estado de alerta de estoque',
                'verbose_name_plural': 'estados de alertas de estoque',
            },
        ),
        migrations.RunPython(seed_stock_reminder_event, unseed_stock_reminder_event),
    ]
